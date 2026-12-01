import { useState } from 'react';
import { Link, Redirect, Route, Switch, useParams } from 'react-router-dom';
import type { ElectionInfo } from '@votingworks/election-definition-backend';
import {
  type ElectionId,
  LanguageCode,
  type NonEnglishLanguageCode,
} from '@votingworks/types';
import { Callout, SearchSelect } from '@votingworks/ui';
import { format } from '@votingworks/utils';
import { getCurrentInProgressElection } from '../api.ts';
import { routerPaths } from '../router_paths.ts';
import { ElectionDefinitionNavigationScreen } from './election_definition_navigation_screen.tsx';

function TranslationsContent({
  electionInfo,
}: {
  electionInfo: ElectionInfo;
}): JSX.Element {
  const { electionId } = electionInfo;
  const languageCodes = Object.values(LanguageCode).filter(
    (code): code is NonEnglishLanguageCode =>
      code !== LanguageCode.ENGLISH && electionInfo.languageCodes.includes(code)
  );
  const [selectedLanguageCode, setSelectedLanguageCode] = useState(
    languageCodes[0]
  );
  return (
    <ElectionDefinitionNavigationScreen
      electionId={electionId}
      title="Translations"
    >
      {languageCodes.length > 0 ? (
        <SearchSelect
          aria-label="Language"
          isSearchable={false}
          options={languageCodes.map((code) => ({
            value: code,
            label: format.languageDisplayName({
              languageCode: code,
              displayLanguageCode: LanguageCode.ENGLISH,
            }),
          }))}
          value={selectedLanguageCode}
          onChange={(code) => setSelectedLanguageCode(code)}
        />
      ) : (
        <Callout icon="Info" color="neutral">
          <div>
            English is the only ballot language enabled. To enable other
            languages, go to{' '}
            <Link to={routerPaths.electionDefinitionInfo(electionId)}>
              Election Info
            </Link>
            .
          </div>
        </Callout>
      )}
    </ElectionDefinitionNavigationScreen>
  );
}

function TranslationsElectionScreen(): JSX.Element | null {
  const { electionId } = useParams<{ electionId: ElectionId }>();
  const getCurrentInProgressElectionQuery =
    getCurrentInProgressElection.useQuery();

  if (!getCurrentInProgressElectionQuery.isSuccess) {
    return null;
  }
  const electionInfo = getCurrentInProgressElectionQuery.data;
  if (electionInfo?.electionId !== electionId) {
    return <Redirect to={routerPaths.election} />;
  }

  return <TranslationsContent electionInfo={electionInfo} />;
}

export function TranslationsScreen(): JSX.Element {
  return (
    <Switch>
      <Route path={`${routerPaths.translations}/:electionId`}>
        <TranslationsElectionScreen />
      </Route>
      <Redirect to={routerPaths.election} />
    </Switch>
  );
}
