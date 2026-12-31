## Markdown sample

A paragraph with **bold**, *italic*, ~~struck~~ text, `inline code` and a [web link](https://example.com/page). Files look like [app.ts](src/app.ts:3).

1. First step
2. Second step
   - with a detail
   - and another one

- [x] done task
- [ ] open task

> A quoted line that says something important.

```ts
export function total(items: number[]): number {
  // adds everything up
  return items.reduce((sum, n) => sum + n, 0)
}
```

| Name | Size | Ready |
|---|---:|:---:|
| Alpha | 12 | yes |
| Beta | 340 | no |

```mermaid
flowchart LR
  A[Message] --> B{Allowed?}
  B -- yes --> C[Run]
  B -- no --> D[Ask]
```

Raw HTML stays text: <img src=x onerror=alert(1)> and <script>alert(2)</script>.

---

The end.
