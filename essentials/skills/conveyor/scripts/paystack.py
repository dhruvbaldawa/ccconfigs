# ABOUTME: The file work of a Paystack review inside a conveyor run: prepares the checkout, puts the findings that were
# ABOUTME: fixed up for checking again, and turns the two agents' files into one list the workflow reads.
# usage: paystack.py start <skill folder> <repo> <base> <about file>
#        paystack.py combine <scratch> [<record of the round before> <finding id>...]
#        paystack.py collect <skill folder> <scratch> <record>
import json, pathlib, re, subprocess, sys

LEVELS = ("critical", "high", "medium", "low")
VERDICTS = ("confirmed", "older", "refuted")

def answer(**fields):
    print(json.dumps(fields))

def prepare(skill, *words, **options):
    return subprocess.run(["bash", str(pathlib.Path(skill) / "scripts" / "prepare.sh"), *words], capture_output=True, text=True, **options)

def start(skill, repo, base, about):
    ran = prepare(skill, "start", "--base", base, "--about", about, cwd=repo)
    if ran.returncode:
        return answer(ok=False, error=ran.stderr.strip()[-600:])
    if subprocess.run(["git", "status", "--porcelain"], cwd=repo, capture_output=True, text=True, check=True).stdout.strip():
        return answer(ok=False, error="the worktree has changes that are not committed")
    given = dict(line.split("=", 1) for line in ran.stdout.splitlines() if "=" in line)
    answer(ok=True, **{k: given[k] for k in ("checkout", "scratch", "base", "head", "about")})

# read_findings gives the reviewer's whole answer, or raises when the file is missing or a field is.
def read_findings(scratch):
    whole = json.loads((scratch / "findings.json").read_text())
    for f in whole["findings"]:
        if f["severity"] not in LEVELS or not (f["file"] and f["title"] and f["body"]):
            raise ValueError("a finding misses a field")
    return whole

# combine adds the findings that were fixed to the candidates, so that the verifier says of each whether the fix
# worked. Running it again changes nothing.
def combine(scratch, record=None, *ids):
    scratch = pathlib.Path(scratch)
    try:
        whole = read_findings(scratch)
        earlier = {r["id"]: r["finding"] for r in json.loads(pathlib.Path(record).read_text())} if record else {}
        carried = [{**earlier[i], "carriedId": i} for i in ids]
    except Exception as e:
        return answer(ok=False, error=f"cannot combine: {e!r}"[:300])
    found = [f for f in whole["findings"] if "carriedId" not in f] + carried
    (scratch / "findings.json").write_text(json.dumps({**whole, "findings": found}, indent=1))
    answer(ok=True, candidates=len(found))

def collect(skill, scratch, record):
    scratch, record = pathlib.Path(scratch), pathlib.Path(record)
    try:
        found = read_findings(scratch)["findings"]
        verdicts = json.loads((scratch / "verdicts.json").read_text())["verdicts"] if found else []
        if sorted(v["index"] for v in verdicts) != list(range(len(found))):
            raise ValueError("verdicts do not match the findings")
        if any(v["verdict"] not in VERDICTS for v in verdicts):
            raise ValueError("unknown verdict")
    except Exception as e:
        return answer(ok=False, error=f"cannot collect: {e!r}"[:300])
    out, ids = [], set()
    for v in sorted(verdicts, key=lambda v: v["index"]):
        if v["verdict"] == "refuted":
            continue
        f = found[v["index"]]
        name = f.pop("carriedId", None) or f["file"] + "-" + re.sub(r"[^a-z0-9]+", "-", f["title"].lower()).strip("-")[:60]
        while name in ids:
            name += "-2"
        ids.add(name)
        out.append({"id": name, "verdict": v["verdict"], "reason": v["reason"], "finding": f})
    record.parent.mkdir(exist_ok=True)
    record.write_text(json.dumps(out, indent=1))
    prepare(skill, "finish", str(scratch), check=True)
    answer(ok=True, total=len(out), raised=len(found), findings=[
        {"id": r["id"], "file": r["finding"]["file"], "severity": r["finding"]["severity"],
         "summary": f'{r["finding"]["title"]} (line {r["finding"].get("startLine")})'} for r in out])

{"start": start, "combine": combine, "collect": collect}[sys.argv[1]](*sys.argv[2:])
