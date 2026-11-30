from openai_codex import Codex

if __name__ == "__main__":
    with Codex() as codex:
        thread = codex.thread_start()
        result = thread.run("Explain this repository in three bullets.")
        print(result.final_response)
