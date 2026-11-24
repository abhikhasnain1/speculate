"""python -m wisp_slice.v2.dump_openapi <out.json> [--all]

Writes the /v2 OpenAPI document (used by openapi-typescript). Builds the app only: no Ollama, no server, no data folder.
"""
from __future__ import annotations

import argparse
import sys

from .openapi import dump


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("output", help="path of the JSON file to write")
    parser.add_argument("--all", action="store_true", help="include the v1 routes as well")
    args = parser.parse_args(argv)
    schema = dump(args.output, everything=args.all)
    print(f"wrote {args.output}: {len(schema['paths'])} paths, {len(schema.get('components', {}).get('schemas', {}))} schemas")
    return 0


if __name__ == "__main__":
    sys.exit(main())
