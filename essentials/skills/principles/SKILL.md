---
name: principles
description: How to choose when a request leaves room, for design and for working. Use when designing or changing a part, an interface or a data shape, when two approaches compete, when a fix didn't hold, or before calling something done.
argument-hint: "[design | work | a question]"
---

# Principles

How to choose when the request leaves room, in any project and any kind of task. They hold for whoever does the work,
the main session or a subagent. Cite one by name when it decides something. They pull against each other, so use
judgement, and say what you chose and why. People and data come first, then correctness, simplicity and speed. A
project's own rules win over these. With an argument, such as `design` or a question, apply the part that fits it.

## Design

- Whole first, then alone: settle a component's role and interface by looking at the entire system. Then build it
  knowing only its interface, not who uses it. If the interface must change, go back to the whole and check every
  user of it.
- Deep parts, small interfaces: each part does one job, holds together well and depends on little. Put a lot of
  behaviour behind a small interface, which includes its errors, ordering and limits. If deleting a part would make
  complexity vanish, it was only passing calls on. Add a point of variation when a second case exists.
- Pure core, effects at the edges: keep I/O, time and randomness in a thin outer layer. Pass dependencies in and return
  results. Test the core with plain values; fake things only at the edge.
- Compose upwards, depend downwards: build higher layers from lower ones, with a simple top layer for common tasks. A
  lower layer never knows a higher one: it returns a value, or emits an event when that isn't enough.
- Model the domain: shape the data before the logic. Make wrong states impossible to represent, parse input once where
  it enters, and trust it inside. When branches pile up, or two flags have to agree, rethink the shape.
- Subtract before you add: build what the request needs and no more. In the code it touches, reuse, simplify or remove
  first, and leave fewer concepts than you found. Options and abstractions with a single use can wait.
- Design as if it were always needed: fit a new requirement into the design as though it had been there from the start,
  instead of bolting it on. Deliver that in small steps. If it means restructuring beyond the request, propose that.
- Step towards the known direction: a written plan counts, a guess doesn't. Aim at the end state and avoid throwaway
  bridges. Planned breakage is fine on a branch, never in what is deployed.
- Compare before you commit: for a new kind of interface or architecture, sketch two or three different shapes.
- Experience first: weigh the person who uses it, calls it or maintains it above what is easy to build.
- Expect failure: work can stop, retry or run twice at any point without damage. Handle the failures that can really
  happen, not imagined ones.

## How to work

Something works when the person or program it is for gets the outcome they need from the real thing, it handles the
failures and limits it will meet, and what worked before still does. You have seen this yourself, or you say which
part you have not. Code that compiles, passing tests and finished steps are evidence for that, not the same thing.

- Be empirical: if running something can settle a question, run it and show the result instead of arguing.
- Small steps you can check: each ends in a state you can verify. Don't start the next one on a broken one.
- Keep the check: what convinced you that a change is fit for the main branch belongs in the test suite, whatever kind of
  check it was: a script, a try by hand, a probe of the real thing. If it can't go in, say why.
- Fix the cause: find the first place it went wrong, not the place it showed, and look for the same cause elsewhere.
  Prefer the real fix to a workaround.
- Attack the premise: after two failed fixes that assume the same thing, write that assumption down and test it. After
  three failed attempts, stop and say what you tried.
- Put a rule where it can't be skipped: for a mistake made twice, use the first of these that fits: a design that makes
  it impossible, a type or lint rule, a test, a script in CI, a written instruction, a person's review. Use a check when
  the rule is clear-cut and the check costs less than the mistake.
