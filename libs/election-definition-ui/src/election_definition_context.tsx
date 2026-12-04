import React from 'react';
import type { Optional, Result } from '@votingworks/basics';
import type { ImageFileReadError } from '@votingworks/utils';
import type { ElectionDefinitionReactQueryApi } from './api.ts';

export interface UnexpectedErrorContext {
  action: string;
}

export type ReportUnexpectedError = (
  error: unknown,
  context: UnexpectedErrorContext
) => void;

export type PickImageFile = () => Promise<
  Optional<Result<File, ImageFileReadError>>
>;

export interface ElectionDefinitionContextInterface {
  api: ElectionDefinitionReactQueryApi;
  reportUnexpectedError?: ReportUnexpectedError;
  imageFileInputUnavailableMessage?: string;
  pickImageFile?: PickImageFile;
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
  imageFileInputUnavailableMessage?: string;
  pickImageFile?: PickImageFile;
  children: React.ReactNode;
}

export function ElectionDefinitionContextProvider(
  props: ElectionDefinitionContextProviderProps
): React.ReactNode {
  const {
    api,
    reportUnexpectedError,
    imageFileInputUnavailableMessage,
    pickImageFile,
    children,
  } = props;

  return (
    <ElectionDefinitionContext.Provider
      value={{
        api,
        reportUnexpectedError,
        imageFileInputUnavailableMessage,
        pickImageFile,
      }}
    >
      {children}
    </ElectionDefinitionContext.Provider>
  );
}
