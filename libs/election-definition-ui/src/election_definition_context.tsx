import React from 'react';
import type { Optional, Result } from '@votingworks/basics';
import type { ImageFileReadError } from '@votingworks/utils';
import type { FileInputButtonProps } from '@votingworks/ui';
import type { ElectionDefinitionReactQueryApi } from './api.ts';

export interface UnexpectedErrorContext {
  action: string;
}

export type ReportUnexpectedError = (
  error: unknown,
  context: UnexpectedErrorContext
) => void;

export interface ImageFileButtonProps extends Pick<
  FileInputButtonProps,
  'disabled' | 'buttonProps' | 'children'
> {
  'aria-label'?: string;
  onPick: (result: Result<File, ImageFileReadError>) => Promise<void>;
}

export interface ElectionDefinitionContextInterface {
  api: ElectionDefinitionReactQueryApi;
  reportUnexpectedError?: ReportUnexpectedError;
  ImageFileButton?: React.ComponentType<ImageFileButtonProps>;
}

export const ElectionDefinitionContext =
  React.createContext<Optional<ElectionDefinitionContextInterface>>(undefined);

export function useElectionDefinitionApi(): ElectionDefinitionReactQueryApi {
  const context = React.useContext(ElectionDefinitionContext);
  if (context === undefined) {
    throw new Error('the ElectionDefinition API was not provided');
  }
  return context.api;
}

export interface ElectionDefinitionContextProviderProps {
  api: ElectionDefinitionReactQueryApi;
  reportUnexpectedError?: ReportUnexpectedError;
  ImageFileButton?: React.ComponentType<ImageFileButtonProps>;
  children: React.ReactNode;
}

export function ElectionDefinitionContextProvider(
  props: ElectionDefinitionContextProviderProps
): React.ReactNode {
  const { api, reportUnexpectedError, ImageFileButton, children } = props;

  return (
    <ElectionDefinitionContext.Provider
      value={{
        api,
        reportUnexpectedError,
        ImageFileButton,
      }}
    >
      {children}
    </ElectionDefinitionContext.Provider>
  );
}
