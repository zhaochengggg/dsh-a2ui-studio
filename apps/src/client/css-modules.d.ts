/** Scoped styles for application cards. @module */
declare module '*.module.css' {
  const classes: Readonly<Record<string, string>>
  export const text: string
  export default classes
}

declare module '*.css' {
  const text: string
  export default text
}
