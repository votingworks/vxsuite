import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useState,
} from 'react';
import { useRouteMatch } from 'react-router-dom';
import { routerPaths } from '../router_paths.ts';

const LastDefinitionTabContext = createContext<string | undefined>(undefined);

export function LastDefinitionTabProvider({
  children,
}: {
  children: ReactNode;
}): JSX.Element {
  const [lastDefinitionTabPath, setLastDefinitionTabPath] = useState<string>();
  const definitionTabUrl = useRouteMatch(
    `${routerPaths.electionDefinition}/:electionId/:tab`
  )?.url;

  useEffect(() => {
    if (definitionTabUrl) {
      setLastDefinitionTabPath(definitionTabUrl);
    }
  }, [definitionTabUrl]);

  return (
    <LastDefinitionTabContext.Provider value={lastDefinitionTabPath}>
      {children}
    </LastDefinitionTabContext.Provider>
  );
}

export function useLastDefinitionTabPath(): string | undefined {
  return useContext(LastDefinitionTabContext);
}
