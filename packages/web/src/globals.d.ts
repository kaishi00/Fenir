declare module "*.css"
interface ImportMeta { readonly env: { readonly PROD: boolean } }
declare module "@fontsource-variable/*"
declare namespace React { interface CSSProperties { [variable: `--${string}`]: string | number | undefined } }
