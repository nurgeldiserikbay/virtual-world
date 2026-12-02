import './styles.css';
import newyear from '@vw/module-newyear';
import { Game } from './game';
import { LocalRepo } from './data/localRepo';

const canvas = document.getElementById('scene') as HTMLCanvasElement;
// Guests keep a draft in this tab; after login the game switches to the server.
const guest = new LocalRepo([newyear]);
const game = new Game(canvas, newyear, guest);
void game.init();

// Handy for debugging from the browser console.
(window as unknown as { vw: Game }).vw = game;
