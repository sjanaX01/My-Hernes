# Frontend components

- `layout/`: shared navigation, theme toggle, page header, and content frame.
- `conversation/`: conversation layout, agents and session sidebar, tabs, chat state,
  message rendering, and composer.
- `models/model-picker.tsx`: provider browsing, model selection, and starred models.
- `settings/`: settings panels and shared popup state.
- `ui/`: shared UI primitives.

The root application layout renders `WorkspaceShell`. Only routes under
`app/(conversation)/` render `ConversationLayout`, which owns the sidebar context.
Home, Plugins, Skills, Models, and Account render their page content directly in
the shared workspace frame.

Component filenames use kebab-case; component names use PascalCase and describe
what they render. Imports use the `@/` alias so moving a component does not change
how it imports shared UI or application utilities.

Browser preference keys, custom event names, API contracts, and session query
parameters remain independent of component filenames.
