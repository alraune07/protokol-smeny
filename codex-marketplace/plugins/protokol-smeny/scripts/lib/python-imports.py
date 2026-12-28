"""Inspect proposed Python text using only the isolated standard library."""
import ast
import io
import json
import sys
import textwrap
import tokenize

sources = json.load(sys.stdin)
def trees(text):
    try:
        yield ast.parse(text)
        return
    except SyntaxError:
        pass
    # A diff hunk can omit a parent block. Preserve lexical boundaries while
    # recovering complete import statements from a partial snippet.
    statement = []
    try:
        for token in tokenize.generate_tokens(io.StringIO(text).readline):
            if token.type in (tokenize.COMMENT, tokenize.INDENT, tokenize.DEDENT, tokenize.NL):
                continue
            statement.append((token.type, token.string))
            if token.type in (tokenize.NEWLINE, tokenize.ENDMARKER):
                if statement[0][1] in ("import", "from"):
                    try:
                        yield ast.parse(tokenize.untokenize(statement))
                    except SyntaxError:
                        pass
                statement.clear()
    except (tokenize.TokenError, IndentationError, SyntaxError):
        pass


roots = set()
for text in sources:
    text = textwrap.dedent(text.replace("\r\n", "\n"))
    nodes = [node for tree in trees(text) for node in ast.walk(tree)]
    importlib_names = {"importlib"}
    loaders = {"__import__"}
    for node in nodes:
        if isinstance(node, ast.Import):
            importlib_names.update(alias.asname or "importlib" for alias in node.names if alias.name == "importlib")
        elif isinstance(node, ast.ImportFrom) and node.level == 0 and node.module == "importlib":
            loaders.update(alias.asname or alias.name for alias in node.names if alias.name == "import_module")
    for node in nodes:
        if isinstance(node, ast.Import):
            names = [entry.name for entry in node.names]
        elif isinstance(node, ast.ImportFrom) and node.level == 0:
            names = [node.module]
        elif isinstance(node, ast.Call) and node.args and isinstance(node.args[0], ast.Constant):
            fn = node.func
            dynamic = isinstance(fn, ast.Name) and fn.id in loaders
            dynamic |= isinstance(fn, ast.Attribute) and isinstance(fn.value, ast.Name) and (
                fn.value.id in importlib_names and fn.attr == "import_module")
            names = [node.args[0].value] if dynamic else []
        else:
            names = []
        for name in names:
            if isinstance(name, str) and name and not name.startswith("."):
                root = name.split(".", 1)[0]
                if root.isidentifier() and root not in sys.stdlib_module_names:
                    roots.add(root)
json.dump(sorted(roots), sys.stdout)
