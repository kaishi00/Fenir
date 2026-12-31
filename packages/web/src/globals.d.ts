declare module "*.css"
declare module "*.css?url" { const at: string; export default at }
interface ImportMeta { readonly env: { readonly PROD: boolean } }
declare module "@fontsource-variable/*"
declare namespace React { interface CSSProperties { [variable: `--${string}`]: string | number | undefined } }
