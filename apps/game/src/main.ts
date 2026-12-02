import './styles.css';
import newyear from '@vw/module-newyear';
import { Game } from './game';
import { LocalRepo } from './data/localRepo';

const canvas = document.getElementById('scene') as HTMLCanvasElement;
// No server yet: every player is a guest and the draft lives in this tab.
const repo = new LocalRepo([newyear]);
const game = new Game(canvas, newyear, repo);
void game.init();

// Handy for debugging from the browser console.
(window as unknown as { vw: Game }).vw = game;
