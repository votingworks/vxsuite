import React from 'react';
import * as fs from 'node:fs/promises';
import ReactDomServer from 'react-dom/server';
import { type Browser, type BrowserContext, chromium } from 'playwright';
import { assert } from '@votingworks/basics';
import { cpus } from 'node:os';
import {
  type Page,
  type PageHandle,
  type RenderDocument,
  type RenderScratchpad,
  type Renderer,
  type RendererPool,
  type SingletonRenderer,
  type Task,
  createDocument,
  createScratchpad,
} from './renderer.tsx';
import { serveBallotFonts } from './ballot_fonts.ts';

function launchChromium() {
  return chromium.launch({
    // Font hinting (https://fonts.google.com/knowledge/glossary/hinting)
    // is on by default, but causes fonts to render more awkwardly at higher
    // resolutions, so we disable it.
    args: ['--font-render-hinting=none'],
  });
}

/**
 * Creates a browser context that runs no page scripts and makes no network
 * requests, since rendered ballots include user-provided HTML.
 */
async function newBrowserContext(browser: Browser): Promise<BrowserContext> {
  const context = await browser.newContext({ javaScriptEnabled: false });
  await context.route('**', (route) => route.abort('blockedbyclient'));
  await serveBallotFonts(context);
  return context;
}

function createRendererFromPage(
  pageHandle: PageHandle
): Omit<Renderer, 'close'> {
  return {
    async createScratchpad(styles): Promise<RenderScratchpad> {
      await pageHandle.page().setContent(
        `<!DOCTYPE html>${ReactDomServer.renderToStaticMarkup(
          <html>
            <head>{styles}</head>
            <body />
          </html>
        )}`
      );
      const document = createDocument(pageHandle);
      return createScratchpad(document);
    },

    async documentFromContent(htmlContent: string): Promise<RenderDocument> {
      await pageHandle.page().setContent(htmlContent);
      return createDocument(pageHandle);
    },

    async documentFromPath(htmlPath: string): Promise<RenderDocument> {
      const content = await fs.readFile(htmlPath, 'utf8');
      return await this.documentFromContent(content);
    },
  };
}

/**
 * Wraps a page in a handle that can later be voided. This enables {@link
 * RendererPool} to guarantee that a page is not used after its task completes,
 * so it can be safely reused by other tasks.
 */
function makePageHandle(page: Page): PageHandle {
  let voided = false;
  return {
    page(): Page {
      assert(!voided, 'Page is no longer available');
      return page;
    },
    void(): void {
      voided = true;
    },
  };
}

/**
 * Creates a {@link Renderer} that uses Playwright to drive a headless Chromium
 * instance. This renderer will create a new browser page for each
 * scratchpad/document created (which is both slow and memory intensive), so it
 * should only be used for small workloads. Otherwise, default to using {@link
 * createPlaywrightRendererPool}.
 */
export async function createPlaywrightRenderer(): Promise<SingletonRenderer> {
  const browser = await launchChromium();
  const context = await newBrowserContext(browser);

  return {
    async createScratchpad(styles): Promise<RenderScratchpad> {
      const pageHandle = makePageHandle(await context.newPage());
      return createRendererFromPage(pageHandle).createScratchpad(styles);
    },

    // @coverage-defer
    async documentFromContent(htmlContent: string): Promise<RenderDocument> {
      const pageHandle = makePageHandle(await context.newPage());
      return createRendererFromPage(pageHandle).documentFromContent(
        htmlContent
      );
    },

    // @coverage-defer
    async documentFromPath(htmlPath: string): Promise<RenderDocument> {
      const pageHandle = makePageHandle(await context.newPage());
      return createRendererFromPage(pageHandle).documentFromPath(htmlPath);
    },

    async close(): Promise<void> {
      await context.close();
      await browser.close();
    },
  };
}

type ExecutingTask<T> = Promise<{
  result: T;
  taskIndex: number;
  self: ExecutingTask<T>;
}>;

/**
 * Runs tasks with a concurrency limit, returning an array of results in the
 * order the tasks were provided.
 */
async function runTasksConcurrently<T>({
  tasks,
  concurrencyLimit,
}: {
  tasks: Array<() => Promise<T>>;
  concurrencyLimit: number;
}): Promise<T[]> {
  const executing = new Set<ExecutingTask<T>>();
  const results: T[] = [];

  async function waitForNextCompletedTask(): Promise<void> {
    const completed = await Promise.race(executing);
    results[completed.taskIndex] = completed.result;
    executing.delete(completed.self);
  }

  for (const [taskIndex, task] of tasks.entries()) {
    const executingTask: ExecutingTask<T> = task().then((result) => ({
      result,
      taskIndex,
      // Return a self-reference so we can remove this promise from the
      // executing set when it completes.
      self: executingTask,
    }));
    executing.add(executingTask);
    if (executing.size >= concurrencyLimit) {
      await waitForNextCompletedTask();
    }
  }

  while (executing.size > 0) {
    await waitForNextCompletedTask();
  }

  return results;
}

/**
 * Creates a {@link RendererPool} that uses Playwright to drive a headless
 * Chromium instance. The renderer pool can run multiple render tasks
 * concurrently and will reuse browser pages across tasks (up to the pool's
 * {@param size}).
 */
export async function createPlaywrightRendererPool(
  // @coverage-defer
  size = cpus().length || 2
): Promise<RendererPool> {
  const browser = await launchChromium();
  const context = await newBrowserContext(browser);

  const pages: Page[] = [];
  let isRunningTasks = false;

  async function runTasks<T>(
    tasks: Array<Task<T>>,
    emitProgress?: (progress: number, total: number) => void
  ): Promise<T[]> {
    assert(!isRunningTasks, 'Cannot run multiple sets of tasks concurrently');
    isRunningTasks = true;

    try {
      emitProgress?.(0, tasks.length);
      let numTasksCompleted = 0;

      return await runTasksConcurrently({
        tasks: tasks.map((task) => async () => {
          const page = pages.pop() ?? (await context.newPage());
          const pageHandle = makePageHandle(page);

          const renderer = createRendererFromPage(pageHandle);
          const result = await task(renderer);

          assert(!page.isClosed(), 'Page should not be closed during task');
          pageHandle.void();
          pages.push(page);

          numTasksCompleted += 1;
          emitProgress?.(numTasksCompleted, tasks.length);

          return result;
        }),
        concurrencyLimit: size,
      });
    } finally {
      isRunningTasks = false;
    }
  }

  return {
    /**
     * Runs multiple render tasks concurrently, yielding results in the order
     * the tasks were provided. Only one set of tasks can be run at a time.
     */
    runTasks,

    /**
     * Runs a single task and returns the result. Cannot be run concurrently
     * with other tasks.
     */
    async runTask<T>(task: Task<T>): Promise<T> {
      const [result] = await runTasks([task]);
      // oxlint-disable-next-line @typescript-eslint/no-non-null-assertion
      return result!;
    },

    async close(): Promise<void> {
      await context.close();
      await browser.close();
    },
  };
}
