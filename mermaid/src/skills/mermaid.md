# Diagrams with the Mermaid component

Use the Mermaid component (`mermaid/diagram`) to show a diagram in the conversation, drawn from Mermaid text. The user can add the card to a dashboard as a widget, so keep the diagram self-explanatory.

## Choose the diagram

| The question | Start the text with |
|---|---|
| Steps, decisions, a process | `flowchart LR` (left to right); `flowchart TD` only for a chain of four steps or fewer |
| Who calls whom, in order | `sequenceDiagram` |
| Types and how they relate | `classDiagram` |
| States and transitions | `stateDiagram-v2` |
| Tables and their keys | `erDiagram` |
| A schedule or plan over time | `gantt` |
| Shares of a whole | `pie` |
| An idea broken into branches | `mindmap` |
| Events in time order | `timeline` |
| Branches and commits | `gitGraph` |
| Values across categories, as bars or a line | `xychart-beta` |

## The data

```json
{ "diagram": "flowchart LR\n  A[Request] --> B{Valid?}\n  B -- yes --> C[Process]\n  B -- no --> D[Reject]" }
```

`diagram` is the Mermaid text and nothing else: no code fence, no explanation.

## Options and settings

Put options for the diagram's type in `data`, next to `diagram`, only when the user asks for them or the diagram needs them. `get_component_schema` lists every one:

```json
{ "diagram": "sequenceDiagram\n  Client->>API: POST /orders\n  API-->>Client: 201", "sequence": { "showSequenceNumbers": true } }
```

| Section | Options |
|---|---|
| `flowchart` | `wrappingWidth`, `diagramPadding` |
| `sequence` | `showSequenceNumbers`, `mirrorActors`, `hideUnusedParticipants`, `messageAlign`, `rightAngles` |
| `gantt` | `axisFormat`, `tickInterval`, `topAxis`, `displayMode`, `weekday` |
| `gitGraph` | `showBranches`, `showCommitLabel`, `rotateCommitLabel`, `mainBranchName`, `parallelCommits` |
| `class` | `hideEmptyMembersBox` |
| `mindmap` | `colorBy`, `maxNodeWidth` |
| `timeline` | `disableMulticolor` |
| `xyChart` | `chartOrientation`, `showDataLabel`, `showLegend` |

Settings go in `config`: `look` (`classic`, `handDrawn`, `neo`), `curve` (the lines of a flowchart, such as `linear` or `step`), `fontSize` (8 to 32), `wrap` (long text in a sequence diagram), `nodeSpacing` and `rankSpacing` (10 to 300).

## Change a diagram on a dashboard

A Mermaid card on a dashboard keeps the data it was made with. Change it through its settings with `update_widget`, in `ui_args.config`:

- To change the diagram, call `get_widget_data` on the card first: its widget context's `source` is the text it draws. Send the whole new text as `diagram`. An empty `diagram` draws the card's own data again.
- To change how it looks, send only the settings the user asked to change, such as `{ "look": "handDrawn" }` or `{ "nodeSpacing": 30 }`. Settings you leave out keep their values.
- A setting cannot be removed, only set again. To undo `look`, `curve`, `fontSize` or `wrap`, send its default: `"classic"`, `"basis"`, `14` or `false`. `nodeSpacing` and `rankSpacing` have no single default, so set them only when the user asks.
- The options for each type cannot be changed on a card. When the user wants one, write it into the diagram text's front matter, `---\nconfig:\n  sequence:\n    showSequenceNumbers: true\n---`, and send that text as `diagram`.

## Rules

- Give every node a short id (`A`, `api`, `db`) and put the words in a label: `api[Orders API]`.
- Put a label in double quotes when it has parentheses, brackets, colons, quotes or slashes: `A["Cost (USD): 10"]`.
- Never name a node `end` in lower case; write `End` or `finish`.
- Start with `flowchart` and not `graph`, and leave a space around every arrow.
- A card is wide and short, so a long flow drawn top down shrinks until it cannot be read: draw a process of more than four steps with `flowchart LR`, and let a long chain wrap into `subgraph` groups.
- Keep a diagram to about 25 nodes and 20,000 characters. When there is more, draw the overview and say what you left out.
- Do not set colors, themes or an `init` directive. The diagram is drawn in the workspace's light or dark mode, and again when the mode changes. Set options in `data` or settings in `config` instead, and in front matter only to change an option on a dashboard card.
- Do not use `click` callbacks or HTML in labels: they are switched off. A link, `click A href "https://example.com"`, opens after the user confirms, and only for https and mailto addresses.
- Dates in a `gantt` are `YYYY-MM-DD`.
- Say what the diagram shows and what stands out; do not describe every box.
