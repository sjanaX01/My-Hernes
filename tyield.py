from myhernes.tools.shell import create_shell

sh = create_shell()
print(sh.run("echo hello; ls | head -3"))
print(sh.run("cd /tmp"))
print(sh.run("pwd"))                       # /tmp  → state persisted
print(sh.run("export X=5"))
print(sh.run("echo $X"))                   # 5
print(sh.run("ls /nonexistent"))           # exit_code 2, error text included
print(sh.run("sleep 10", timeout=2))       # timed_out=True, shell restarted
sh.close()