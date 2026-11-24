"""Run the development-only loopback service."""

import uvicorn


def main() -> None:
    uvicorn.run(
        "wisp_slice.service:app",
        host="127.0.0.1",
        port=8765,
        access_log=False,
        reload=False,
    )


if __name__ == "__main__":
    main()
