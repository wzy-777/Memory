import { describe, expect, it } from 'bun:test';
import { buildSync } from 'esbuild';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

// The local five-step bar, its screens' own buttons, and the local choice/storage screen, rendered from the real
// components (no DOM needed). Lists of steps, screens and states come from their one definition.
const compiled = buildSync({
  stdin: {
    resolveDir: resolve(import.meta.dir, '../../../src/ui/my-work'), loader: 'tsx', contents: `
      import React from 'react';
      import { renderToStaticMarkup } from 'react-dom/server';
      import { SetupStepBar } from './src/setup/screens/step-bar';
      import { ChoiceScreen } from './src/setup/screens/choice-screen';
      import { FinishSetupScreen } from './src/setup/screens/finish-setup-screen';
      import { LaunchScreen } from './src/setup/screens/launch-screen';
      import { RevealScreen } from './src/setup/screens/reveal-screen';
      import { SAMPLE_REQUESTS } from './src/data';
      import { SAMPLE_FOCUS_AREAS } from './src/data-goals';
      export { initialFlowState, SETUP_STEPS, ROUTED_SETUP_STEPS, SETUP_PROGRESS_STEPS, SETUP_PROGRESS_STATES, PROGRESS_STEP_WORDS, PROGRESS_STEP_OF_SCREEN, SCAN_PHASE_RUNNING } from './src/setup/setup-flow';
      export { SAMPLE_REQUESTS, SAMPLE_FOCUS_AREAS };
      const noop = () => {};
      export const renderBar = (step, flow) => renderToStaticMarkup(<SetupStepBar step={step} flow={flow} />);
      export const renderChoice = (back = null, saving = false) => renderToStaticMarkup(<ChoiceScreen saving={saving} back={back} onChoose={noop} />);
      const tool = { id: 'claude-code', name: 'Claude Code', installed: true };
      export const renderFinish = (back = null, selected = ['claude-code']) => renderToStaticMarkup(<FinishSetupScreen tools={[tool]} selected={selected} onSelect={noop} back={back} onContinue={noop} />);
      export const renderLaunch = (back = null) => renderToStaticMarkup(<LaunchScreen tools={[tool]} back={back} onDone={noop} />);
      export const renderReveal = (reveal, scanComplete = false) => renderToStaticMarkup(<RevealScreen agents={[]} reveal={reveal} extraction={{ state: 'ok', step: null }} recentPrompts={[]} scanComplete={scanComplete} onContinue={noop} />);
    `,
  },
  tsconfig: resolve(import.meta.dir, '../../../src/ui/my-work/tsconfig.app.json'),
  bundle: true, write: false, format: 'cjs', platform: 'node',
  loader: { '.webp': 'dataurl', '.css': 'empty' }, define: { 'process.env.NODE_ENV': '"production"' },
}).outputFiles[0].text;

function fixture() {
  const module = { exports: {} as any };
  new Function('module', 'exports', 'require', compiled)(module, module.exports, createRequire(import.meta.url));
  return module.exports;
}

const app = fixture();
const NAMES: string[] = app.SETUP_PROGRESS_STEPS.map((step: string) => app.PROGRESS_STEP_WORDS[step]);
const STATES = new RegExp(`<li data-state="(${app.SETUP_PROGRESS_STATES.join('|')})"[^>]*>([\\s\\S]*?)<\\/li>`, 'g');
const items = (html: string) => [...html.matchAll(STATES)].map(([, state, body]) => ({ state, body }));
const navyButtons = (html: string) => html.match(/<button[^>]*class="[^"]*\bprimary\b[^"]*"[^>]*>/g) ?? [];
const backButton = (html: string) => html.match(/<button[^>]*setup-back[^>]*>[\s\S]*?<\/button>/)?.[0] ?? null;
const back = { onBack: () => {}, waitsFor: null };

describe('setup step bar (local flow)', () => {
  it('lists every step on each screen, with the screen\'s own step current', () => {
    for (const step of app.ROUTED_SETUP_STEPS) {
      const html = app.renderBar(step, app.initialFlowState(false));
      expect(html).toContain('aria-label="Setup progress"');
      const bar = items(html);
      expect(bar.map((item: { body: string }) => item.body.match(/class="step-name">([^<]+)</)?.[1])).toEqual(NAMES);
      expect(html.match(/aria-current="step"/g)).toHaveLength(1);
      expect(bar.find((item: { state: string }) => item.state === 'current')?.body).toContain(`>${app.PROGRESS_STEP_WORDS[app.PROGRESS_STEP_OF_SCREEN[step]]}<`);
    }
  });

  it('ticks a step only after the person has done it, and says so in words', () => {
    const start = app.initialFlowState(false);
    const installing = items(app.renderBar('install', { ...start, installationComplete: false }));
    expect(installing.map((item: { state: string }) => item.state)).toEqual(['current', 'upcoming', 'upcoming', 'upcoming', 'upcoming']);
    expect(installing.some((item: { body: string }) => item.body.includes('lucide-check'))).toBe(false);
    const planning = items(app.renderBar('finish-setup', { ...start, scanComplete: true, revealContinued: true, choiceContinued: true }));
    expect(planning.map((item: { state: string }) => item.state)).toEqual(['done', 'done', 'done', 'current', 'upcoming']);
    for (const item of planning) {
      expect(item.body.includes('lucide-check')).toBe(item.state === 'done');
      expect(item.body.includes('<span class="sr-only"> (completed)</span>')).toBe(item.state === 'done');
    }
  });
});

describe('local setup screens', () => {
  it('offers this computer as the one local storage choice, with no account offer', () => {
    const html = app.renderChoice() as string;
    expect(html).toContain('This computer');
    expect(html).toContain('Use this computer');
    expect(html).toContain('Memory stays on this computer');
    expect(html).not.toContain('Cloud Sync');
    expect(html).not.toContain('cloud-sync-offer');
    expect(html).not.toContain('$12');
    expect(html).not.toContain('$99');
    expect(navyButtons(html)).toHaveLength(1);
  });

  it('shows the picked tool as connected in Finish Setup and keeps one primary action', () => {
    const html = app.renderFinish() as string;
    expect(html).toContain('Claude Code');
    expect(html).toContain('Connected');
    expect(html).toContain('Finish setup');
    expect(navyButtons(html)).toHaveLength(1);
  });

  it('puts Back on screens that have an earlier screen, and waits while the scan runs', () => {
    for (const html of [app.renderChoice(back), app.renderFinish(back), app.renderLaunch(back)] as string[]) {
      const button = backButton(html);
      expect(button).not.toBeNull();
      expect(button).toContain('>Back</button>');
      expect(button).toContain('text-action setup-back');
      expect(button).not.toContain('aria-disabled="true"');
    }
    const scanning = app.renderChoice({ ...back, waitsFor: 'scan' }) as string;
    expect(backButton(scanning)).toContain('aria-disabled="true"');
    expect(scanning).toContain('Back waits while the scan runs.');
    const saving = app.renderChoice(back, true) as string;
    expect(backButton(saving)).toBeNull(); // a saving choice hides Back
  });
});

describe('setup reveal rows', () => {
  const reveal = (requests = app.SAMPLE_REQUESTS) => app.renderReveal({ goals: [], work: [], rules: [], focusAreas: app.SAMPLE_FOCUS_AREAS, requests }) as string;

  it('keeps "Explore this focus" on each row as a quiet action, never a navy button', () => {
    const html = reveal();
    const rows = (html.match(/<li class="reveal-area">/g) ?? []).length;
    expect(rows).toBeGreaterThan(0);
    const explore = html.match(/<button[^>]*>Explore this focus[\s\S]*?<\/button>/g) ?? [];
    expect(explore).toHaveLength(rows);
    for (const button of explore) {
      expect(button).toContain('text-action');
      expect(button).not.toMatch(/class="[^"]*\bprimary\b/);
      expect(button).toMatch(/aria-describedby="[^"]+"/);
    }
    expect(navyButtons(html)).toHaveLength(1);
  });

  it('gives a fresh install with no history a short next-session screen', () => {
    const html = app.renderReveal({ goals: [], work: [], rules: [], focusAreas: [], requests: [] }, true) as string;
    expect(html).toContain('Start with your next session');
    expect(html).not.toContain('Cloud Sync');
    expect(navyButtons(html)).toHaveLength(1);
  });
});
