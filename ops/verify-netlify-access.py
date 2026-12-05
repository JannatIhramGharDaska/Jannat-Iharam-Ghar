"""Check public Netlify origins without credentials or following redirects."""

import concurrent.futures
import os
import re
import subprocess
import sys


SITE = "courageous-cuchufli-0ede60.netlify.app"
KNOWN = (
    "jannatihramghar.com",
    "www.jannatihramghar.com",
    SITE,
    f"6b12f12133f4c13428825df6--{SITE}",
)
HOST = re.compile(r"(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}")
BLOCKED = {"401", "403", "404", "410", "451"}


def probe(host):
    statuses = []
    for scheme in ("https", "http"):
        result = subprocess.run(
            ["curl", "-q", "--silent", "--noproxy", "*", "--connect-timeout", "5",
             "--max-time", "10", "--output", os.devnull, "--write-out", "%{http_code}\n%{redirect_url}",
             f"{scheme}://{host}/"],
            capture_output=True, text=True, check=False,
        )
        statuses.append(result.stdout.split("\n", 1) if result.returncode == 0 else ("unverified", ""))
    (https, _), (http, redirect) = statuses
    print(f"{host} HTTPS {https} HTTP {http}", flush=True)
    # An HTTP error or redirect cannot establish the HTTPS result. Require HTTPS
    # to be blocked and HTTP to be blocked or redirect to the checked HTTPS URL.
    http_blocked = http in BLOCKED or (
        http in {"301", "302", "303", "307", "308"} and redirect == f"https://{host}/"
    )
    return https != "unverified" and http != "unverified", https in BLOCKED and http_blocked


def main():
    extra = os.environ.get("EXTRA_NETLIFY_HOSTS", "").lower().split()
    if len(extra) > 500 or any(not HOST.fullmatch(host) for host in extra):
        sys.exit("Supply up to 500 bare public hostnames from the Netlify inventory.")
    mode = os.environ.get("NETLIFY_ACCESS_MODE")
    if mode not in {"baseline", "require_blocked"}:
        sys.exit("Unexpected access check mode.")
    if mode == "require_blocked" and os.environ.get("INVENTORY_CONFIRMED") != "true":
        sys.exit("Confirm the inventory includes every production alias and deploy permalink.")
    hosts = tuple(dict.fromkeys((*KNOWN, *extra)))
    with concurrent.futures.ThreadPoolExecutor(max_workers=16) as executor:
        results = list(executor.map(probe, hosts))
    if not all(reached for reached, _ in results):
        sys.exit("The runner did not receive an HTTP and HTTPS response from every hostname.")
    if mode == "require_blocked" and not all(blocked for _, blocked in results):
        sys.exit("The runner could not verify blocked access for every hostname.")


if __name__ == "__main__":
    main()
