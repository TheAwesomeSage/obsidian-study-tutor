"""Code traces: the same programs as the plugin's code kit, printing each step.

Each run_* function returns {"trace": [lines], "answers": {...}}.
Edit them, add print statements, and run sim.py again to see what changes.
"""
from collections import deque

NODE_IDS = "ABCDEFGH"


def run_recursion(s):
    trace, calls, depth = [], [0], [0, 0]
    names = {"factorial": "fact", "fibonacci": "fib", "sum-to-n": "sum"}

    def label(k):
        return f"power({s['base']}, {k})" if s["function"] == "power" else f"{names[s['function']]}({k})"

    def call(k):
        calls[0] += 1
        depth[0] += 1
        depth[1] = max(depth[1], depth[0])
        trace.append("  " * (depth[0] - 1) + f"call {label(k)}")
        fn = s["function"]
        if fn == "factorial":
            v = 1 if k <= 1 else k * call(k - 1)
        elif fn == "fibonacci":
            v = k if k < 2 else call(k - 1) + call(k - 2)
        elif fn == "power":
            v = 1 if k == 0 else s["base"] * call(k - 1)
        else:
            v = 0 if k == 0 else k + call(k - 1)
        trace.append("  " * (depth[0] - 1) + f"{label(k)} returns {v}")
        depth[0] -= 1
        return v

    result = call(s["n"])
    return {"trace": trace, "answers": {"result": result, "calls": calls[0], "max-depth": depth[1]}}


def run_linked_list(s):
    values, op, trace = list(s["values"]), s["operation"], []
    # A plain list of [value, next_index] pairs stands in for nodes and pointers.
    nodes = [[v, i + 1 if i + 1 < len(values) else None] for i, v in enumerate(values)]
    head = 0 if nodes else None

    def walk():
        out, at = [], head
        while at is not None and len(out) < 32:
            out.append(nodes[at][0])
            at = nodes[at][1]
        return out

    if op == "insert-head" or (op == "insert-at" and s["index"] == 0):
        nodes.append([s["value"], head])
        head = len(nodes) - 1
        trace.append(f"new node {s['value']} points at the old head; head = new")
    elif op == "insert-at":
        curr = head
        for _ in range(s["index"] - 1):
            curr = nodes[curr][1]
        nodes.append([s["value"], nodes[curr][1]])
        nodes[curr][1] = len(nodes) - 1
        trace.append(f"after node {nodes[curr][0]}: new.next = curr.next, curr.next = new")
    elif op == "delete-value":
        if head is not None and nodes[head][0] == s["value"]:
            head = nodes[head][1]
            trace.append("the head holds the value: head = head.next")
        else:
            prev, curr = head, nodes[head][1] if head is not None else None
            while curr is not None and nodes[curr][0] != s["value"]:
                trace.append(f"{nodes[curr][0]} != {s['value']}: move along")
                prev, curr = curr, nodes[curr][1]
            if curr is None:
                trace.append(f"{s['value']} is not in the list")
            else:
                nodes[prev][1] = nodes[curr][1]
                trace.append(f"found {s['value']}: prev.next = curr.next")
    else:
        prev, curr = None, head
        while curr is not None:
            nxt = nodes[curr][1]
            nodes[curr][1] = prev
            trace.append(f"turn node {nodes[curr][0]} to point back")
            prev, curr = curr, nxt
        head = prev
    trace.append("list: " + " -> ".join(map(str, walk())))
    return {"trace": trace, "answers": {"final-list": walk()}}


def adjacency(s):
    names = NODE_IDS[: s["nodes"]]
    adj = {n: [] for n in names}
    for e in s["edges"]:
        adj[e["from"]].append((e["to"], e["weight"]))
        adj[e["to"]].append((e["from"], e["weight"]))
    for n in adj:
        adj[n].sort()
    return adj


def run_graph_search(s):
    adj, order, dist, trace = adjacency(s), [], {}, []
    start = s["start"]
    if s["algorithm"] == "bfs":
        queue, dist[start] = deque([start]), 0
        while queue:
            u = queue.popleft()
            order.append(u)
            trace.append(f"visit {u}, queue {list(queue)}")
            for v, _ in adj[u]:
                if v not in dist:
                    dist[v] = dist[u] + 1
                    queue.append(v)
    elif s["algorithm"] == "dfs":
        def visit(u):
            order.append(u)
            trace.append(f"visit {u}")
            for v, _ in adj[u]:
                if v not in order:
                    visit(v)
        visit(start)
    else:
        done, dist[start] = set(), 0
        while True:
            open_ = sorted((d, n) for n, d in dist.items() if n not in done)
            if not open_:
                break
            d, u = open_[0]
            done.add(u)
            order.append(u)
            trace.append(f"settle {u} at distance {d}")
            for v, w in adj[u]:
                if v not in done and (v not in dist or d + w < dist[v]):
                    dist[v] = d + w
    return {"trace": trace, "answers": {"visit-order": order, "distance": dist.get(s["target"])}}


def run_sorting(s):
    a, alg, trace = list(s["values"]), s["algorithm"], []
    count = {"comparisons": 0, "swaps": 0, "writes": 0}

    def less(i, j):
        count["comparisons"] += 1
        return a[i] < a[j]

    def swap(i, j):
        if i != j:
            a[i], a[j] = a[j], a[i]
            count["swaps"] += 1
            trace.append(f"swap a[{i}] and a[{j}]: {a}")

    n = len(a)
    if alg == "bubble":
        for end in range(n - 1, 0, -1):
            for i in range(end):
                if less(i + 1, i):
                    swap(i, i + 1)
    elif alg == "insertion":
        for i in range(1, n):
            j = i
            while j > 0 and less(j, j - 1):
                swap(j, j - 1)
                j -= 1
    elif alg == "selection":
        for i in range(n - 1):
            m = i
            for j in range(i + 1, n):
                if less(j, m):
                    m = j
            swap(i, m)
    elif alg == "merge":
        def sort(lo, hi):
            if hi - lo < 2:
                return
            mid = (lo + hi) // 2
            sort(lo, mid)
            sort(mid, hi)
            merged, i, j = [], lo, mid
            while i < mid and j < hi:
                if less(j, i):
                    merged.append(a[j]); j += 1
                else:
                    merged.append(a[i]); i += 1
            merged += a[i:mid] + a[j:hi]
            a[lo:hi] = merged
            count["writes"] += len(merged)
            trace.append(f"merge a[{lo}:{hi}]: {a}")
        sort(0, n)
    else:
        def sort(lo, hi):
            if lo >= hi:
                return
            p = lo
            for j in range(lo, hi):
                if less(j, hi):
                    swap(p, j)
                    p += 1
            swap(p, hi)
            sort(lo, p - 1)
            sort(p + 1, hi)
        sort(0, n - 1)
    trace.append(f"sorted: {a} with {count['comparisons']} comparisons and {count['swaps']} swaps")
    return {"trace": trace, "answers": {"comparisons": count["comparisons"], "swaps": count["swaps"], "final": a}}


def run_bst(s):
    nodes, trace = [], []  # each node: [key, left, right, depth]
    for key in s["keys"]:
        if not nodes:
            nodes.append([key, None, None, 0])
            trace.append(f"insert {key} as the root")
            continue
        at = 0
        while True:
            if key == nodes[at][0]:
                break
            side = 1 if key < nodes[at][0] else 2
            if nodes[at][side] is None:
                nodes.append([key, None, None, nodes[at][3] + 1])
                nodes[at][side] = len(nodes) - 1
                trace.append(f"insert {key} as the {'left' if side == 1 else 'right'} child of {nodes[at][0]}")
                break
            at = nodes[at][side]
    order = []

    def walk(i):
        if i is None:
            return
        if s["traversal"] == "preorder":
            order.append(nodes[i][0])
        walk(nodes[i][1])
        if s["traversal"] == "inorder":
            order.append(nodes[i][0])
        walk(nodes[i][2])
        if s["traversal"] == "postorder":
            order.append(nodes[i][0])

    if s["traversal"] == "level-order":
        queue = deque([0] if nodes else [])
        while queue:
            i = queue.popleft()
            order.append(nodes[i][0])
            queue.extend(c for c in (nodes[i][1], nodes[i][2]) if c is not None)
    else:
        walk(0 if nodes else None)
    trace.append(f"{s['traversal']}: {order}")
    return {"trace": trace, "answers": {"traversal": order, "height": max((n[3] for n in nodes), default=0)}}


def run_hash_table(s):
    m, slots, collisions, slot_of, trace = s["size"], [[] for _ in range(s["size"])], 0, {}, []
    for k in s["keys"]:
        i = k % m
        if s["method"] == "chaining":
            if slots[i]:
                collisions += 1
            slots[i].append(k)
        else:
            while slots[i]:
                collisions += 1
                trace.append(f"slot {i} is taken by {slots[i][0]}, try {(i + 1) % m}")
                i = (i + 1) % m
            slots[i].append(k)
        slot_of[k] = i
        trace.append(f"put {k} in slot {i}")
    trace.append(f"table: {slots}")
    return {"trace": trace, "answers": {"slot-of-last": slot_of[s["keys"][-1]], "collisions": collisions}}


def run_dp(s):
    a, b, lcs = s["first"], s["second"], s["problem"] == "lcs"
    t = [[0] * (len(b) + 1) for _ in range(len(a) + 1)]
    for i in range(len(a) + 1):
        t[i][0] = 0 if lcs else i
    for j in range(len(b) + 1):
        t[0][j] = 0 if lcs else j
    for i in range(1, len(a) + 1):
        for j in range(1, len(b) + 1):
            same = a[i - 1] == b[j - 1]
            if lcs:
                t[i][j] = t[i - 1][j - 1] + 1 if same else max(t[i - 1][j], t[i][j - 1])
            else:
                t[i][j] = t[i - 1][j - 1] if same else 1 + min(t[i - 1][j], t[i][j - 1], t[i - 1][j - 1])
    trace = ["    " + "  ".join(" " + c for c in b)] + [(a[i - 1] if i else " ") + "  " + "  ".join(f"{v:2d}" for v in row) for i, row in enumerate(t)]
    return {"trace": trace, "answers": {"answer": t[len(a)][len(b)]}}


RUNNERS = {
    "sim-recursion": run_recursion, "sim-linked-list": run_linked_list, "sim-graph-search": run_graph_search,
    "sim-sorting": run_sorting, "sim-bst": run_bst, "sim-hash-table": run_hash_table, "sim-dp": run_dp,
}
