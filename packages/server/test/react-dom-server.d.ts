// Test-only typing: qa-findings.test.ts server-renders a storefront component. The server package does not
// depend on @types/react-dom, and only this function is used.
declare module 'react-dom/server' {
  export function renderToStaticMarkup(element: unknown): string;
}
