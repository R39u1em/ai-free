import tempfile, unittest
from pathlib import Path
from registry import Registry

class RegistryTest(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.path=Path(self.tmp.name)/"registry.sqlite"
        self.r=Registry(self.path)
        self.r.project("Автономный кодер","https://chatgpt.com/g/g-p-example/project")
        self.task=self.r.task("Fix bug","Regression passes","Do not change Mona")
    def tearDown(self):
        self.r.close()
        self.tmp.cleanup()
    def chat(self,role,n):
        return self.r.chat(self.task,role,"https://chatgpt.com/c/"+str(n))
    def test_rotation_and_restart(self):
        first=self.chat("leader",1)
        worker=self.chat("worker",2)
        self.r.snapshot(self.task,"leader",first,0,{"next":"Check tests","facts":[],"hypotheses":["possible race"]},"save-1")
        self.r.operation(self.task,"op-1","Launch CI")
        self.r.transition(self.task,"op-1","planned","started")
        new=self.chat("leader",3)
        self.r.close()
        self.r=Registry(self.path)
        p=self.r.resume(self.task,"leader")
        self.assertEqual(p["chat"]["id"],new)
        self.assertEqual(p["chat"]["previous_id"],first)
        self.assertEqual(p["requirements"]["goal"],"Fix bug")
        self.assertEqual(p["context"]["next"],"Check tests")
        self.assertEqual(p["unresolved_operations"][0]["state"],"started")
        self.assertEqual(self.r.resume(self.task,"worker")["chat"]["id"],worker)
        self.assertEqual(len(self.r.status(self.task)["chats"]),3)
        with self.assertRaises(ValueError):
            self.r.snapshot(self.task,"leader",first,1,{"next":"wrong chat"},"old-chat")
    def test_snapshots_idempotency_and_stale(self):
        c=self.chat("worker",4)
        a=self.r.snapshot(self.task,"worker",c,0,{"next":"test"},"event1")
        self.assertEqual(a,self.r.snapshot(self.task,"worker",c,0,{"next":"test"},"event1"))
        with self.assertRaises(ValueError):
            self.r.snapshot(self.task,"worker",c,0,{"next":"different"},"event1")
        with self.assertRaises(ValueError):
            self.r.snapshot(self.task,"worker",c,0,{"next":"stale"},"event2")
        self.r.snapshot(self.task,"worker",c,1,{"next":"review"},"event2")
        self.assertEqual(len(self.r.status(self.task)["snapshots"]),2)
    def test_operation_recovery_and_acceptance(self):
        self.r.operation(self.task,"ci","Run regression")
        self.r.operation(self.task,"ci","Run regression")
        self.r.transition(self.task,"ci","planned","started")
        with self.assertRaises(ValueError):
            self.r.transition(self.task,"ci","planned","started")
        self.r.checkpoint(self.task,"cp1","Regression passes")
        with self.assertRaises(ValueError):
            self.r.accept(self.task,"cp1","test log",True)
        self.r.transition(self.task,"ci","started","unknown")
        self.r.transition(self.task,"ci","unknown","completed","run 123")
        self.r.transition(self.task,"ci","completed","verified","independent inspection")
        with self.assertRaises(ValueError):
            self.r.accept(self.task,"cp1","test log",False)
        self.r.accept(self.task,"cp1","test log",True)
        self.assertEqual(self.r.status(self.task)["checkpoints"][0]["state"],"accepted")
    def test_scope_and_pause(self):
        with self.assertRaises(ValueError):self.r.chat(self.task,"worker","https://chatgpt.com.evil.example/c/1")
        c=self.chat("leader",5)
        self.r.pause(self.task,True)
        with self.assertRaises(ValueError):self.r.snapshot(self.task,"leader",c,0,{"next":"x"},"x")
        with self.assertRaises(ValueError):self.r.operation(self.task,"o","x")
        self.r.pause(self.task,False)
        self.r.snapshot(self.task,"leader",c,0,{"next":"x"},"x")
    def test_backup(self):
        self.chat("leader",6)
        backup=Path(self.tmp.name)/"backup.sqlite"
        self.r.backup(backup)
        with self.assertRaises(FileExistsError):self.r.backup(backup)
        b=Registry(backup)
        try:self.assertEqual(b.status(self.task)["chats"][0]["role"],"leader")
        finally:b.close()

    def test_long_chain_100_turns_with_rotation_and_restart(self):
        chats={role:self.chat(role,100+i) for i,role in enumerate(("leader","worker"))}
        versions={"leader":0,"worker":0}
        for i in range(100):
            role="leader" if i%2==0 else "worker"
            if i and i%10==0:
                chats[role]=self.chat(role,1000+i)
                self.r.close()
                self.r=Registry(self.path)
            versions[role]=self.r.snapshot(self.task,role,chats[role],versions[role],
                {"next":"step "+str(i+1),"facts":[],"hypotheses":[]},"step-"+str(i))
        status=self.r.status(self.task)
        self.assertEqual(len(status["snapshots"]),100)
        self.assertEqual(sum(c["active"] for c in status["chats"]),2)
        for role in ("leader","worker"):
            p=self.r.resume(self.task,role)
            self.assertEqual(p["version"],50)
            self.assertEqual(p["other_role_version"],50)
            self.assertEqual(p["chat"]["id"],chats[role])
            self.assertNotIn("snapshots",p)
            self.assertEqual(p["requirements"]["criteria"],"Regression passes")

if __name__=="__main__":unittest.main()
