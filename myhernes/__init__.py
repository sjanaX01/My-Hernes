def main() -> None:
    import uvicorn
    uvicorn.run("api.v1.api:app", host="127.0.0.1", port=8000, proxy_headers=False)
