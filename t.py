import os

BASE_PATH = os.path.dirname(os.path.abspath(__file__))


def GetAllSession():
    sessions = os.listdir(os.path.join(BASE_PATH, "sessions"))
    print(sessions)
    
GetAllSession()
    
    