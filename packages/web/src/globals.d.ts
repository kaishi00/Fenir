declare module "*.css"
declare module "@fontsource-variable/*"
declare namespace React { interface CSSProperties { [variable: `--${string}`]: string | number | undefined } }
