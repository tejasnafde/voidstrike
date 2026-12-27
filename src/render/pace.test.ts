import { expect, it } from 'vitest';
import { Pace } from './pace';

const run = (p: Pace, hz: number, sec: number): Pace => {
  for (let i = 0; i < hz * sec; i++) p.add(1 / hz);
  return p;
};

it('finds a fast display and keeps its pace as the goal when frames get slower', () => {
  const p = run(new Pace(), 180, 4);
  expect(p.budget(0)).toBeCloseTo(1000 / 180, 1);
  run(p, 90, 4);
  expect(p.budget(0)).toBeCloseTo(1000 / 180, 1);
  expect(p.average).toBeGreaterThan(p.budget(0) * 1.115);
});

it('follows a frame limit, but never asks for more than the display gives', () => {
  expect(run(new Pace(), 180, 4).budget(60)).toBeCloseTo(1000 / 60, 1);
  expect(run(new Pace(), 60, 4).budget(120)).toBeCloseTo(1000 / 60, 1);
});

it('treats a slow machine as too slow, not as a slow display', () => {
  const p = run(new Pace(), 40, 4);
  expect(p.average).toBeGreaterThan(p.budget(undefined) * 1.115);
});
