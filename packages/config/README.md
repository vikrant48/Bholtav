# @bholtav/config

Shared tooling configuration. Nothing here ships to users.

- `tsconfig/base.json` – strict TypeScript settings every workspace extends
- `tsconfig/node.json` – NestJS services (ESM, decorators)
- `tsconfig/library.json` – shared packages compiled to `dist/`
- `tsconfig/nextjs.json` – Next.js apps
- `eslint/*.js` – ESLint flat configs (`base`, `nest`, `next`, `expo`)
