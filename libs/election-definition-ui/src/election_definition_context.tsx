import React from 'react';
import type { Optional } from '@votingworks/basics';
import type { ElectionDefinitionReactQueryApi } from './api.ts';

export interface UnexpectedErrorContext {
  action: string;
}

export type ReportUnexpectedError = (
  error: unknown,
  context: UnexpectedErrorContext
) => void;

export interface ElectionDefinitionContextInterface {
  api: ElectionDefinitionReactQueryApi;
  reportUnexpectedError?: ReportUnexpectedError;
  imageFileInputUnavailableMessage?: string;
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
  children: React.ReactNode;
}

export function ElectionDefinitionContextProvider(
  props: ElectionDefinitionContextProviderProps
): React.ReactNode {
  const {
    api,
    reportUnexpectedError,
    imageFileInputUnavailableMessage,
    children,
  } = props;

  return (
    <ElectionDefinitionContext.Provider
      value={{
        api,
        reportUnexpectedError,
        imageFileInputUnavailableMessage,
      }}
    >
      {children}
    </ElectionDefinitionContext.Provider>
  );
}
