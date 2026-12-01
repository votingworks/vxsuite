/* eslint-disable no-restricted-globals -- runs in the browser */
import { Buffer } from 'node:buffer';
import ReactDomServer from 'react-dom/server';
import {
  type Page,
  type RenderDocument,
  type Renderer,
  createDocument,
  createScratchpad,
} from '../renderer.tsx';
import { PAGE_CLASS } from '../ballot_components.tsx';
import { inlineBallotFonts } from '../ballot_fonts.ts';

function browserPage(): Page {
  return {
    evaluate<R, Arg>(fn: (arg: Arg) => R, arg: Arg) {
      return fn(arg);
    },

    pdf() {
      return Promise.resolve(Buffer.from(''));
    },

    close() {
      return Promise.resolve();
    },

    content() {
      return Promise.resolve('');
    },

    isClosed() {
      return false;
    },

    setContent() {
      throw new Error('Not implemented');
    },
  };
}

function createBrowserPreviewDocument(styles?: JSX.Element): RenderDocument {
  document.head.innerHTML += inlineBallotFonts(
    ReactDomServer.renderToString(
      <>
        {styles}
        <style type="text/css">
          {`
        body {
          background-color: #ccc;
          padding: 0.25in;
        }

        .${PAGE_CLASS} {
          margin-left: auto;
          margin-right: auto;
          margin-bottom: 0.25in;
        }
      `}
        </style>
      </>
    )
  );

  return createDocument({ page: browserPage, void: () => {} });
}

export function createBrowserPreviewRenderer(): Renderer {
  let renderDocument: RenderDocument;
  return {
    createScratchpad(styles) {
      renderDocument = createBrowserPreviewDocument(styles);
      return Promise.resolve(createScratchpad(renderDocument));
    },
    documentFromContent(htmlContent) {
      renderDocument = createBrowserPreviewDocument();
      document.documentElement.innerHTML = inlineBallotFonts(htmlContent);
      return Promise.resolve(renderDocument);
    },
    documentFromPath() {
      throw new Error('not applicable');
    },
  };
}
