"""
CLI: Import a template bundle.

Usage:
  python -m cli.import_bundle <bundle_path> [--no-validate] [--quiet]
  python -m cli.import_bundle --validate-only <bundle_path>
"""
import sys
import argparse
from pathlib import Path

# Ensure src/Backend is on path
sys.path.insert(0, str(Path(__file__).parent.parent))

from services.bundle_validator import validate_bundle
from services.bundle_importer import import_bundle


def main():
    parser = argparse.ArgumentParser(description="Import a Fundi template bundle")
    parser.add_argument("bundle_path", help="Path to bundle folder or .zip")
    parser.add_argument("--no-validate", action="store_true",
                        help="Skip validation before import")
    parser.add_argument("--validate-only", action="store_true",
                        help="Only validate, do not import")
    parser.add_argument("--quiet", action="store_true")
    args = parser.parse_args()

    path = Path(args.bundle_path)

    if args.validate_only:
        result = validate_bundle(path)
        print(result.report())
        sys.exit(0 if result.ok else 1)

    summary = import_bundle(
        path,
        validate=not args.no_validate,
        verbose=not args.quiet,
    )
    print("Import summary:", summary)


if __name__ == "__main__":
    main()
