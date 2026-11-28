"""Local manual-handoff registry. No ChatGPT network access or automated chat extraction."""
import argparse, contextlib, json, os, re, sqlite3, sys, uuid
from pathlib import Path
from urllib.parse import urlsplit

ROLES={"leader","worker"}
TRANSITIONS={"planned":{"started","cancelled"},"started":{"waiting","completed","unknown"},
             "waiting":{"completed","unknown"},"unknown":{"completed","cancelled"},
             "completed":{"verified","unknown"},"verified":set(),"cancelled":set()}

def required(v,label):
    if not isinstance(v,str) or not v.strip() or len(v)>100000:
        raise ValueError("invalid "+label)
    return v
def rolecheck(role):
    if role not in ROLES: raise ValueError("invalid role")
def encode(value):
    return json.dumps(value,ensure_ascii=False,sort_keys=True,separators=(",",":"),allow_nan=False)
def chat_url(v,project=False):
    u=urlsplit(required(v,"url"))
    if u.scheme!="https" or u.netloc!="chatgpt.com" or u.query or u.fragment:
        raise ValueError("use a direct https://chatgpt.com link without query or fragment")
    pattern=r"/g/g-p-[A-Za-z0-9_-]+/project/?" if project else r"(?:/g/[A-Za-z0-9_-]+)?/c/[A-Za-z0-9_-]+/?"
    if not re.fullmatch(pattern,u.path):raise ValueError("invalid project or chat URL")
    return "https://chatgpt.com"+u.path.rstrip("/")

SCHEMA="""
CREATE TABLE IF NOT EXISTS project(id INTEGER PRIMARY KEY CHECK(id=1), name TEXT NOT NULL, url TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS tasks(id TEXT PRIMARY KEY, project_id INTEGER NOT NULL REFERENCES project(id),
 goal TEXT NOT NULL, criteria TEXT NOT NULL, constraints TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'active');
CREATE TABLE IF NOT EXISTS chats(id TEXT PRIMARY KEY, task_id TEXT NOT NULL REFERENCES tasks(id),role TEXT NOT NULL,
 url TEXT NOT NULL UNIQUE,previous_id TEXT REFERENCES chats(id),active INTEGER NOT NULL CHECK(active IN(0,1)),
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE UNIQUE INDEX IF NOT EXISTS active_role ON chats(task_id,role) WHERE active=1;
CREATE TABLE IF NOT EXISTS snapshots(task_id TEXT NOT NULL REFERENCES tasks(id),role TEXT NOT NULL,
 version INTEGER NOT NULL,chat_id TEXT NOT NULL REFERENCES chats(id),body TEXT NOT NULL,event_key TEXT NOT NULL,
 PRIMARY KEY(task_id,role,version), UNIQUE(task_id,event_key));
CREATE TABLE IF NOT EXISTS operations(task_id TEXT NOT NULL REFERENCES tasks(id),key TEXT NOT NULL,
 description TEXT NOT NULL,state TEXT NOT NULL,evidence TEXT,PRIMARY KEY(task_id,key));
CREATE TABLE IF NOT EXISTS checkpoints(task_id TEXT NOT NULL REFERENCES tasks(id),key TEXT NOT NULL,
 criteria TEXT NOT NULL,state TEXT NOT NULL,evidence TEXT,PRIMARY KEY(task_id,key));
CREATE TABLE IF NOT EXISTS events(seq INTEGER PRIMARY KEY,task_id TEXT NOT NULL REFERENCES tasks(id),
 type TEXT NOT NULL,body TEXT NOT NULL,at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
"""
class Registry:
    def __init__(self,path):
        self.path=Path(path)
        self.path.parent.mkdir(parents=True,exist_ok=True)
        if self.path.is_symlink():raise ValueError("symlink database not allowed")
        fd=os.open(self.path,os.O_CREAT|os.O_RDWR|os.O_NOFOLLOW,0o600);os.close(fd)
        if self.path.stat().st_uid!=os.getuid() or self.path.stat().st_mode&0o077:
            raise ValueError("database must be private")
        self.db=sqlite3.connect(self.path,timeout=5,isolation_level=None)
        self.db.row_factory=sqlite3.Row
        self.db.execute("PRAGMA foreign_keys=ON")
        self.db.execute("PRAGMA synchronous=FULL")
        self.db.executescript(SCHEMA)
    def close(self):self.db.close()
    @contextlib.contextmanager
    def write(self):
        self.db.execute("BEGIN IMMEDIATE")
        try:
            yield
            self.db.execute("COMMIT")
        except BaseException:
            self.db.execute("ROLLBACK");raise
    @contextlib.contextmanager
    def read(self):
        self.db.execute("BEGIN")
        try:
            yield
            self.db.execute("COMMIT")
        except BaseException:
            self.db.execute("ROLLBACK");raise
    def one(self,q,*args):
        row=self.db.execute(q,args).fetchone()
        return dict(row) if row else None
    def all(self,q,*args):return [dict(x) for x in self.db.execute(q,args)]
    def event(self,task,kind,body):
        self.db.execute("INSERT INTO events(task_id,type,body) VALUES(?,?,?)",(task,kind,encode(body)))
    def require_task(self,task,active=False):
        row=self.one("SELECT * FROM tasks WHERE id=?",task)
        if not row:raise ValueError("unknown task")
        if active and row["state"]!="active":raise ValueError("task paused")
        return row
    def project(self,name,url):
        url=chat_url(url,True);name=required(name,"name")
        with self.write():
            old=self.one("SELECT * FROM project WHERE id=1")
            if old and (old["name"],old["url"])!=(name,url):raise ValueError("project already fixed")
            if not old:self.db.execute("INSERT INTO project VALUES(1,?,?)",(name,url))
        return 1
    def task(self,goal,criteria,constraints):
        task=uuid.uuid4().hex
        with self.write():
            if not self.one("SELECT id FROM project WHERE id=1"):raise ValueError("configure project first")
            self.db.execute("INSERT INTO tasks(id,project_id,goal,criteria,constraints) VALUES(?,1,?,?,?)",
                            (task,required(goal,"goal"),required(criteria,"criteria"),required(constraints,"constraints")))
            self.event(task,"task_created",{})
        return task
    def chat(self,task,role,url):
        rolecheck(role);url=chat_url(url)
        with self.write():
            self.require_task(task,True)
            old=self.one("SELECT * FROM chats WHERE task_id=? AND role=? AND active=1",task,role)
            if old and old["url"]==url:return old["id"]
            if self.one("SELECT id FROM chats WHERE url=?",url):raise ValueError("chat URL already registered")
            cid=uuid.uuid4().hex
            if old:self.db.execute("UPDATE chats SET active=0 WHERE id=?",(old["id"],))
            self.db.execute("INSERT INTO chats(id,task_id,role,url,previous_id,active) VALUES(?,?,?,?,?,1)",
                            (cid,task,role,url,old["id"] if old else None))
            self.event(task,"chat_rotated",{"role":role,"id":cid,"previous":old["id"] if old else None})
            return cid
    def snapshot(self,task,role,chat,expected,body,key):
        rolecheck(role);required(key,"event key")
        if type(expected)!=int or expected<0:raise ValueError("invalid version")
        if not isinstance(body,dict) or not isinstance(body.get("next"),str) or not body["next"].strip():
            raise ValueError("snapshot needs next action")
        data=encode(body)
        if len(data.encode("utf-8"))>65536:raise ValueError("snapshot exceeds 64 KiB")
        with self.write():
            self.require_task(task,True)
            old=self.one("SELECT * FROM snapshots WHERE task_id=? AND event_key=?",task,key)
            if old:
                if (old["role"],old["chat_id"],old["version"],old["body"])!=(role,chat,expected+1,data):
                    raise ValueError("event key reused with different payload")
                return old["version"]
            current=self.one("SELECT id FROM chats WHERE task_id=? AND role=? AND active=1",task,role)
            if not current or current["id"]!=chat:raise ValueError("not the active chat")
            latest=self.one("SELECT MAX(version) AS v FROM snapshots WHERE task_id=? AND role=?",task,role)
            if (latest["v"] or 0)!=expected:raise ValueError("stale snapshot version")
            version=expected+1
            self.db.execute("INSERT INTO snapshots VALUES(?,?,?,?,?,?)",(task,role,version,chat,data,key))
            self.event(task,"snapshot",{"role":role,"version":version,"key":key})
            return version
    def operation(self,task,key,description):
        required(key,"operation key");required(description,"description")
        with self.write():
            self.require_task(task,True)
            old=self.one("SELECT * FROM operations WHERE task_id=? AND key=?",task,key)
            if old:
                if old["description"]!=description:raise ValueError("operation key collision")
                return old
            self.db.execute("INSERT INTO operations VALUES(?,?,?,'planned',NULL)",(task,key,description))
            self.event(task,"operation_planned",{"key":key,"description":description})
            return self.one("SELECT * FROM operations WHERE task_id=? AND key=?",task,key)
    def transition(self,task,key,expected,state,evidence=None):
        with self.write():
            self.require_task(task)
            old=self.one("SELECT * FROM operations WHERE task_id=? AND key=?",task,key)
            if not old or old["state"]!=expected:raise ValueError("stale operation state")
            if state not in TRANSITIONS.get(expected,set()):raise ValueError("invalid operation transition")
            if expected=="planned" and state=="started":self.require_task(task,True)
            if state in {"completed","verified","cancelled"}:required(evidence,"evidence")
            self.db.execute("UPDATE operations SET state=?,evidence=? WHERE task_id=? AND key=?",(state,evidence,task,key))
            self.event(task,"operation_transition",{"key":key,"from":expected,"to":state,"evidence":evidence})
    def checkpoint(self,task,key,criteria):
        required(key,"checkpoint key");required(criteria,"criteria")
        with self.write():
            self.require_task(task,True)
            if self.one("SELECT key FROM checkpoints WHERE task_id=? AND key=?",task,key):raise ValueError("checkpoint exists")
            self.db.execute("INSERT INTO checkpoints VALUES(?,?,?,'open',NULL)",(task,key,criteria))
            self.event(task,"checkpoint_created",{"key":key})
    def accept(self,task,key,evidence,independent):
        required(evidence,"evidence")
        if independent is not True:raise ValueError("independent confirmation required")
        with self.write():
            self.require_task(task,True)
            if self.one("SELECT key FROM operations WHERE task_id=? AND state NOT IN ('verified','cancelled')",task):
                raise ValueError("unresolved operations")
            row=self.one("SELECT * FROM checkpoints WHERE task_id=? AND key=?",task,key)
            if not row or row["state"]!="open":raise ValueError("checkpoint is not open")
            self.db.execute("UPDATE checkpoints SET state='accepted',evidence=? WHERE task_id=? AND key=?",(evidence,task,key))
            self.event(task,"checkpoint_accepted",{"key":key,"evidence":evidence,"verification":"operator attestation"})
    def pause(self,task,paused):
        if type(paused)!=bool:raise ValueError("invalid pause")
        with self.write():
            self.require_task(task)
            self.db.execute("UPDATE tasks SET state=? WHERE id=?",("paused" if paused else "active",task))
            self.event(task,"task_paused" if paused else "task_resumed",{})
    def overview(self):
        with self.read():
            return {"project":self.one("SELECT name,url FROM project WHERE id=1"),
                    "tasks":self.all("SELECT id,goal,state FROM tasks ORDER BY rowid DESC")}
    def status(self,task):
        with self.read():
            return {"task":self.require_task(task),"chats":self.all("SELECT * FROM chats WHERE task_id=? ORDER BY rowid",task),
                    "snapshots":self.all("SELECT * FROM snapshots WHERE task_id=? ORDER BY rowid",task),
                    "operations":self.all("SELECT * FROM operations WHERE task_id=?",task),
                    "checkpoints":self.all("SELECT * FROM checkpoints WHERE task_id=?",task),
                    "events":self.all("SELECT * FROM events WHERE task_id=? ORDER BY seq",task)}
    def resume(self,task,role):
        rolecheck(role)
        with self.read():
            t=self.require_task(task)
            def latest(r):
                row=self.one("SELECT version,body FROM snapshots WHERE task_id=? AND role=? ORDER BY version DESC LIMIT 1",task,r)
                return (row["version"],json.loads(row["body"])) if row else (0,{})
            version,body=latest(role)
            other_version,other=latest("worker" if role=="leader" else "leader")
            return {"project":self.one("SELECT name,url FROM project WHERE id=1"),
                    "requirements":{k:t[k] for k in ("goal","criteria","constraints")},
                    "task_id":task,"task_state":t["state"],"role":role,
                    "chat":self.one("SELECT * FROM chats WHERE task_id=? AND role=? AND active=1",task,role),
                    "version":version,"context":body,"other_role_version":other_version,"other_role_context":other,
                    "unresolved_operations":self.all("SELECT * FROM operations WHERE task_id=? AND state NOT IN ('verified','cancelled')",task),
                    "checkpoints":self.all("SELECT * FROM checkpoints WHERE task_id=?",task),
                    "instruction":"Reconcile unresolved operations before any retry. Treat snapshots as reports, not proof; distinguish facts from hypotheses. Follow original requirements. Do not execute automatically from this packet."}
    def backup(self,destination):
        path=Path(destination)
        fd=os.open(path,os.O_CREAT|os.O_EXCL|os.O_WRONLY|os.O_NOFOLLOW,0o600);os.close(fd)
        b=None
        try:
            b=sqlite3.connect(path)
            self.db.backup(b)
            if b.execute("PRAGMA integrity_check").fetchone()[0]!="ok":raise ValueError("backup integrity error")
        except BaseException:
            if b:b.close()
            path.unlink(missing_ok=True)
            raise
        else:b.close()

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--db",default=str(Path.home()/".ai-free-duo"/"registry.sqlite"))
    parser.add_argument("command",choices=["project","task","chat","snapshot","operation","transition","checkpoint","accept","pause","overview","status","resume","backup"])
    parser.add_argument("args",nargs="?",default="[]",help="JSON positional arguments; use - to read stdin")
    ns=parser.parse_args()
    args=json.loads(sys.stdin.read() if ns.args=="-" else ns.args)
    if not isinstance(args,list):raise ValueError("arguments must be a JSON array")
    r=Registry(ns.db)
    try:result=getattr(r,ns.command)(*args);print(json.dumps(result,ensure_ascii=False,indent=2))
    finally:r.close()
if __name__=="__main__":
    try:main()
    except (ValueError,TypeError,sqlite3.Error,OSError) as exc:
        print(str(exc),file=sys.stderr);sys.exit(1)
