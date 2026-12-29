/** Where an order came from. */
export enum MenuOrderSource {
  /** A guest ordered from the public menu. */
  MENU = 'menu',
  /** The owner recorded a sale made offline. */
  MANUAL = 'manual',
}
