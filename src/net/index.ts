// The only way in to the network. Nothing outside this folder may import Trystero.
export { connectWithTrystero as connect, MAX_PEOPLE } from './trysteroSession';
export type { Connect, Mic, Person, RoomSession, RoomSnapshot, UnavailableReason } from './types';
