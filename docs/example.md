# Weekly notes

zmd renders Markdown **while you type**, the way GitHub does: no split preview, no *mode switching*. Write `# ` and the line becomes a heading; write ```` ```python ```` and press Enter for a code block. Links like [the repo](https://github.com/Z323323/zmd) stay clickable with Ctrl+click.

## To do

- [x] Replace the old Markdown editor
- [x] Add an icon and an app-grid entry
- [ ] Write the next post

## Snippet

```python
def greet(name: str) -> str:
    return f"Hello, {name}!"  # plain Python
```

> Files are saved back as clean, portable Markdown.

| Shortcut | Action |
| --- | --- |
| Ctrl+S | Save |
| Ctrl+U | Show Markdown source |

## Math

The area of a circle is $A = \pi r^2$, and

$$
\int_0^1 x^2\,dx = \frac{1}{3}
$$

> [!TIP]
> Click a formula to edit it. Write `\#` for a literal # :sparkles:

```mermaid
graph LR
  Write --> Render --> Save
```
