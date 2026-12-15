import type {
  Api,
  PrecinctScannerStatus,
  SoundName,
} from '@votingworks/scan-backend';
import React, { useEffect, useState } from 'react';
import * as grout from '@votingworks/grout';
import { sleep } from '@votingworks/basics';
import {
  hashQueryKey,
  QueryClient,
  type QueryKey,
  useMutation,
  type UseMutationResult,
  useQuery,
  useQueryClient,
  type UseQueryOptions,
} from '@tanstack/react-query';
import {
  AUTH_STATUS_POLLING_INTERVAL_MS,
  USB_DRIVE_STATUS_POLLING_INTERVAL_MS,
  QUERY_CLIENT_DEFAULT_OPTIONS,
  shouldRetry,
  createUiStringsApi,
  createSystemCallApi,
  useAudioControls,
  useAudioEnabledByUser,
} from '@votingworks/ui';
import type { DiagnosticRecord } from '@votingworks/types';

const PRINTER_STATUS_POLLING_INTERVAL_MS = 100;

export type ApiClient = grout.Client<Api>;

export function createApiClient(): ApiClient {
  return grout.createClient<Api>({ baseUrl: '/api' });
}

export const ApiClientContext = React.createContext<ApiClient | undefined>(
  undefined
);

export function useApiClient(): ApiClient {
  const apiClient = React.useContext(ApiClientContext);
  // @coverage-defer
  if (!apiClient) {
    throw new Error('ApiClientContext.Provider not found');
  }
  return apiClient;
}

export function createQueryClient(): QueryClient {
  return new QueryClient({ defaultOptions: QUERY_CLIENT_DEFAULT_OPTIONS });
}

export const getMachineConfig = {
  queryKey(): QueryKey {
    return ['getMachineConfig'];
  },
  useQuery() {
    const apiClient = useApiClient();
    return useQuery(this.queryKey(), () => apiClient.getMachineConfig());
  },
} as const;

export const getAuthStatus = {
  queryKey(): QueryKey {
    return ['getAuthStatus'];
  },
  useQuery() {
    const apiClient = useApiClient();
    return useQuery(this.queryKey(), () => apiClient.getAuthStatus(), {
      refetchInterval: AUTH_STATUS_POLLING_INTERVAL_MS,
    });
  },
} as const;

export const checkPin = {
  useMutation() {
    const apiClient = useApiClient();
    const queryClient = useQueryClient();
    return useMutation(apiClient.checkPin, {
      // @coverage-defer
      async onSuccess() {
        // Because we poll auth status with high frequency, this invalidation isn't strictly
        // necessary
        await queryClient.invalidateQueries(getAuthStatus.queryKey());
      },
    });
  },
} as const;

export const logOut = {
  useMutation() {
    const apiClient = useApiClient();
    const queryClient = useQueryClient();
    return useMutation(apiClient.logOut, {
      async onSuccess() {
        // Because we poll auth status with high frequency, this invalidation isn't strictly
        // necessary
        await queryClient.invalidateQueries(getAuthStatus.queryKey());
      },
    });
  },
} as const;

export const updateSessionExpiry = {
  useMutation() {
    const apiClient = useApiClient();
    const queryClient = useQueryClient();
    return useMutation(apiClient.updateSessionExpiry, {
      // @coverage-defer
      async onSuccess() {
        // Because we poll auth status with high frequency, this invalidation isn't strictly
        // necessary
        await queryClient.invalidateQueries(getAuthStatus.queryKey());
      },
    });
  },
} as const;

export const getConfig = {
  queryKey(): QueryKey {
    return ['getConfig'];
  },
  useQuery() {
    const apiClient = useApiClient();
    return useQuery(this.queryKey(), () => apiClient.getConfig());
  },
} as const;

export const getPollsInfo = {
  queryKey(): QueryKey {
    return ['getPollsInfo'];
  },
  useQuery() {
    const apiClient = useApiClient();
    return useQuery(this.queryKey(), () => apiClient.getPollsInfo());
  },
} as const;

export const getUsbDriveStatus = {
  queryKey(): QueryKey {
    return ['getUsbDriveStatus'];
  },
  useQuery() {
    const apiClient = useApiClient();
    return useQuery(this.queryKey(), () => apiClient.getUsbDriveStatus(), {
      refetchInterval: USB_DRIVE_STATUS_POLLING_INTERVAL_MS,
    });
  },
} as const;

export const getPrinterStatus = {
  queryKey(): QueryKey {
    return ['getPrinterStatus'];
  },
  useQuery() {
    const apiClient = useApiClient();
    return useQuery(this.queryKey(), () => apiClient.getPrinterStatus(), {
      refetchInterval: PRINTER_STATUS_POLLING_INTERVAL_MS,
    });
  },
} as const;

export const getDiskSpaceSummary = {
  queryKey(): QueryKey {
    return ['getDiskSpaceSummary'];
  },
  useQuery() {
    const apiClient = useApiClient();
    return useQuery(this.queryKey(), () => apiClient.getDiskSpaceSummary(), {
      // disk space availability could change between queries for a variety
      // reasons, so always treat it as stale
      staleTime: 0,
    });
  },
} as const;

export const getMostRecentPrinterDiagnostic = {
  queryKey(): QueryKey {
    return ['getMostRecentPrinterDiagnostic'];
  },
  useQuery() {
    const apiClient = useApiClient();
    return useQuery(this.queryKey(), () =>
      apiClient.getMostRecentPrinterDiagnostic()
    );
  },
} as const;

export const ejectUsbDrive = {
  useMutation() {
    const apiClient = useApiClient();
    const queryClient = useQueryClient();
    return useMutation(apiClient.ejectUsbDrive, {
      async onSuccess() {
        await queryClient.invalidateQueries(getUsbDriveStatus.queryKey());
      },
    });
  },
} as const;

export const uiStringsApi = createUiStringsApi(useApiClient);

export const configureFromElectionPackageOnUsbDrive = {
  useMutation() {
    const apiClient = useApiClient();
    const queryClient = useQueryClient();
    return useMutation(apiClient.configureFromElectionPackageOnUsbDrive, {
      async onSuccess() {
        await queryClient.invalidateQueries(getConfig.queryKey());
        await uiStringsApi.onMachineConfigurationChange(queryClient);
      },
    });
  },
} as const;

export const setPollingPlaceId = {
  useMutation() {
    const apiClient = useApiClient();
    const queryClient = useQueryClient();
    return useMutation(apiClient.setPollingPlaceId, {
      async onSuccess() {
        await Promise.all([
          queryClient.invalidateQueries(getConfig.queryKey()),

          // Changing the polling place after polls open resets polls to closed
          queryClient.invalidateQueries(getPollsInfo.queryKey()),
        ]);
      },
    });
  },
} as const;

export const setIsSoundMuted = {
  useMutation() {
    const apiClient = useApiClient();
    const queryClient = useQueryClient();
    return useMutation(apiClient.setIsSoundMuted, {
      async onSuccess() {
        await queryClient.invalidateQueries(getConfig.queryKey());
      },
    });
  },
} as const;

export const setIsDoubleFeedDetectionDisabled = {
  useMutation() {
    const apiClient = useApiClient();
    const queryClient = useQueryClient();
    return useMutation(apiClient.setIsDoubleFeedDetectionDisabled, {
      async onSuccess() {
        await queryClient.invalidateQueries(getConfig.queryKey());
      },
    });
  },
} as const;

export const setIsContinuousExportEnabled = {
  useMutation() {
    const apiClient = useApiClient();
    const queryClient = useQueryClient();
    return useMutation(apiClient.setIsContinuousExportEnabled, {
      async onSuccess() {
        await queryClient.invalidateQueries(getConfig.queryKey());
      },
    });
  },
} as const;

export const setTestMode = {
  useMutation() {
    const apiClient = useApiClient();
    const queryClient = useQueryClient();
    return useMutation(apiClient.setTestMode, {
      async onSuccess() {
        // If doesUsbDriveRequireCastVoteRecordSync was true, switching from test mode to official
        // mode resets it back to false. To avoid a flicker of the warning prompting you to sync
        // CVRs before you can switch from official mode to test mode, we invalidate this query
        // first.
        await queryClient.invalidateQueries(getUsbDriveStatus.queryKey());

        await queryClient.invalidateQueries(getConfig.queryKey());

        // Changing the mode after polls open resets polls to closed
        await queryClient.invalidateQueries(getPollsInfo.queryKey());
      },
    });
  },
} as const;

export const setBallotCastingMode = {
  useMutation() {
    const apiClient = useApiClient();
    const queryClient = useQueryClient();
    return useMutation(apiClient.setBallotCastingMode, {
      async onSuccess() {
        await Promise.all([
          queryClient.invalidateQueries(getConfig.queryKey()),

          // Changing the mode resets polls to closed
          queryClient.invalidateQueries(getPollsInfo.queryKey()),
        ]);
      },
    });
  },
} as const;

export const getQuickResultsReportingUrl = {
  queryKey(): QueryKey {
    return ['getQuickResultsReportingUrl'];
  },
  useQuery() {
    const apiClient = useApiClient();
    return useQuery(
      this.queryKey(),
      () => apiClient.getQuickResultsReportingUrl(),
      { cacheTime: 0 } // Always generate a fresh QR code value
    );
  },
} as const;

export const openPolls = {
  useMutation() {
    const apiClient = useApiClient();
    const queryClient = useQueryClient();
    return useMutation(apiClient.openPolls, {
      async onSuccess() {
        await queryClient.invalidateQueries(getPollsInfo.queryKey());
        await queryClient.invalidateQueries(
          getQuickResultsReportingUrl.queryKey()
        );
      },
    });
  },
} as const;

export const closePolls = {
  useMutation() {
    const apiClient = useApiClient();
    const queryClient = useQueryClient();
    return useMutation(apiClient.closePolls, {
      async onSuccess() {
        await queryClient.invalidateQueries(getPollsInfo.queryKey());
        await queryClient.invalidateQueries(
          getQuickResultsReportingUrl.queryKey()
        );
      },
    });
  },
} as const;

export const pauseVoting = {
  useMutation() {
    const apiClient = useApiClient();
    const queryClient = useQueryClient();
    return useMutation(apiClient.pauseVoting, {
      async onSuccess() {
        await queryClient.invalidateQueries(getPollsInfo.queryKey());
        await queryClient.invalidateQueries(
          getQuickResultsReportingUrl.queryKey()
        );
      },
    });
  },
} as const;

export const resumeVoting = {
  useMutation() {
    const apiClient = useApiClient();
    const queryClient = useQueryClient();
    return useMutation(apiClient.resumeVoting, {
      async onSuccess() {
        await queryClient.invalidateQueries(getPollsInfo.queryKey());
        await queryClient.invalidateQueries(
          getQuickResultsReportingUrl.queryKey()
        );
      },
    });
  },
} as const;

export const resetPollsToPaused = {
  useMutation() {
    const apiClient = useApiClient();
    const queryClient = useQueryClient();
    return useMutation(apiClient.resetPollsToPaused, {
      async onSuccess() {
        await queryClient.invalidateQueries(getPollsInfo.queryKey());
      },
    });
  },
} as const;

export const exportCastVoteRecordsToUsbDrive = {
  useMutation() {
    const apiClient = useApiClient();
    return useMutation(apiClient.exportCastVoteRecordsToUsbDrive);
  },
} as const;

export const getScannerStatus = {
  queryKey(): QueryKey {
    return ['getScannerStatus'];
  },
  /** Never fetches on its own; `useStatusUpdates` keeps it current. */
  useQuery() {
    return useQuery<PrecinctScannerStatus>(this.queryKey(), {
      enabled: false,
    });
  },
} as const;

const STATUS_UPDATE_RETRY_DELAY_MS = 1000;

/** Excluded from cache resets since nothing would refetch it. */
const STATUS_UPDATE_QUERY_HASH = hashQueryKey(getScannerStatus.queryKey());

/**
 * Long-polls the backend for status changes. Mount once, at the app root.
 * Throws during render once retries are exhausted, like a failed query would.
 */
export function useStatusUpdates(): void {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  const [error, setError] = useState<{ cause: unknown }>();

  useEffect(() => {
    let isCanceled = false;

    async function pollForever(): Promise<void> {
      let since: number | undefined;
      let failures = 0;
      while (!isCanceled) {
        try {
          const update = await apiClient.getStatusUpdate({ since });
          if (isCanceled) return;
          since = update.revision;
          failures = 0;
          queryClient.setQueryData(
            getScannerStatus.queryKey(),
            update.statuses.scanner
          );
        } catch (cause) {
          if (isCanceled) return;
          if (!shouldRetry(failures, cause)) {
            setError({ cause });
            return;
          }
          since = undefined;
          await sleep(STATUS_UPDATE_RETRY_DELAY_MS * 2 ** failures);
          failures += 1;
        }
      }
    }

    void pollForever();
    return () => {
      isCanceled = true;
    };
  }, [apiClient, queryClient]);

  if (error) throw error.cause;
}

export const unconfigureElection = {
  useMutation() {
    const apiClient = useApiClient();
    const queryClient = useQueryClient();
    return useMutation(apiClient.unconfigureElection, {
      async onSuccess() {
        // If we configure with a different election, any data in the cache will
        // correspond to the previous election, so we don't just invalidate, but
        // reset all queries to clear their cached data, since invalidated
        // queries may still return stale data while refetching.
        await queryClient.resetQueries({
          predicate: (query) => query.queryHash !== STATUS_UPDATE_QUERY_HASH,
        });
      },
    });
  },
} as const;

export const acceptBallot = {
  useMutation() {
    const apiClient = useApiClient();
    return useMutation(apiClient.acceptBallot);
  },
} as const;

export const returnBallot = {
  useMutation() {
    const apiClient = useApiClient();
    return useMutation(apiClient.returnBallot);
  },
} as const;

export const readyForNextBallot = {
  useMutation() {
    const apiClient = useApiClient();
    return useMutation(apiClient.readyForNextBallot);
  },
} as const;

export const beginDoubleFeedCalibration = {
  useMutation() {
    const apiClient = useApiClient();
    return useMutation(apiClient.beginDoubleFeedCalibration);
  },
} as const;

export const endDoubleFeedCalibration = {
  useMutation() {
    const apiClient = useApiClient();
    return useMutation(apiClient.endDoubleFeedCalibration);
  },
} as const;

export const beginImageSensorCalibration = {
  useMutation() {
    const apiClient = useApiClient();
    return useMutation(apiClient.beginImageSensorCalibration);
  },
} as const;

export const endImageSensorCalibration = {
  useMutation() {
    const apiClient = useApiClient();
    return useMutation(apiClient.endImageSensorCalibration);
  },
} as const;

export const getMostRecentScannerDiagnostic = {
  queryKey(): QueryKey {
    return ['getMostRecentScannerDiagnostic'];
  },
  useQuery(options?: UseQueryOptions<DiagnosticRecord | null>) {
    const apiClient = useApiClient();
    return useQuery(
      this.queryKey(),
      () => apiClient.getMostRecentScannerDiagnostic(),
      options
    );
  },
} as const;

export const beginScannerDiagnostic = {
  useMutation() {
    const apiClient = useApiClient();
    return useMutation(apiClient.beginScannerDiagnostic);
  },
} as const;

export const endScannerDiagnostic = {
  useMutation() {
    const apiClient = useApiClient();
    const queryClient = useQueryClient();
    return useMutation(apiClient.endScannerDiagnostic, {
      async onSuccess() {
        await queryClient.invalidateQueries(
          getMostRecentScannerDiagnostic.queryKey()
        );
      },
    });
  },
} as const;

export const printReport = {
  useMutation() {
    const apiClient = useApiClient();
    return useMutation(apiClient.printReport);
  },
} as const;

export const printWriteInImageReport = {
  useMutation() {
    const apiClient = useApiClient();
    return useMutation(apiClient.printWriteInImageReport);
  },
} as const;

export const printTestPage = {
  useMutation() {
    const apiClient = useApiClient();
    const queryClient = useQueryClient();
    return useMutation(apiClient.printTestPage, {
      async onSuccess() {
        await queryClient.invalidateQueries(
          getMostRecentPrinterDiagnostic.queryKey()
        );
      },
    });
  },
} as const;

export const logTestPrintOutcome = {
  useMutation() {
    const apiClient = useApiClient();
    const queryClient = useQueryClient();
    return useMutation(apiClient.logTestPrintOutcome, {
      async onSuccess() {
        await queryClient.invalidateQueries(
          getMostRecentPrinterDiagnostic.queryKey()
        );
      },
    });
  },
} as const;

export const getMostRecentAudioDiagnostic = {
  queryKey(): QueryKey {
    return ['getMostRecentAudioDiagnostic'];
  },
  useQuery() {
    const apiClient = useApiClient();
    return useQuery(this.queryKey(), () =>
      apiClient.getMostRecentAudioDiagnostic()
    );
  },
} as const;

export const getMostRecentUpsDiagnostic = {
  queryKey(): QueryKey {
    return ['getMostRecentUpsDiagnostic'];
  },
  useQuery() {
    const apiClient = useApiClient();
    return useQuery(this.queryKey(), () =>
      apiClient.getMostRecentUpsDiagnostic()
    );
  },
} as const;

export const logAudioDiagnosticOutcome = {
  useMutation() {
    const apiClient = useApiClient();
    const queryClient = useQueryClient();
    return useMutation(apiClient.logAudioDiagnosticOutcome, {
      async onSuccess() {
        await queryClient.invalidateQueries(
          getMostRecentAudioDiagnostic.queryKey()
        );
      },
    });
  },
} as const;

export const logUpsDiagnosticOutcome = {
  useMutation() {
    const apiClient = useApiClient();
    const queryClient = useQueryClient();
    return useMutation(apiClient.logUpsDiagnosticOutcome, {
      // @coverage-defer
      async onSuccess() {
        await queryClient.invalidateQueries(
          getMostRecentUpsDiagnostic.queryKey()
        );
      },
    });
  },
} as const;

export const saveReadinessReport = {
  useMutation() {
    const apiClient = useApiClient();
    return useMutation(apiClient.saveReadinessReport);
  },
} as const;

export const saveBallotAuditIdSecretKey = {
  useMutation() {
    const apiClient = useApiClient();
    return useMutation(apiClient.saveBallotAuditIdSecretKey);
  },
} as const;

export const systemCallApi = createSystemCallApi(useApiClient);

export const playSound = {
  useMutation: () => usePlaySoundMutation(useApiClient),
} as const;

/**
 * {@link playSound} client implementation, broken out for sharing with
 * the HWTA client.
 */
export function usePlaySoundMutation(
  useClient: () => Pick<ApiClient, 'playSound'>
): UseMutationResult<void, unknown, { name: SoundName }, unknown> {
  const ttsAudio = useAudioControls();
  const ttsWasEnabled = React.useRef(useAudioEnabledByUser());

  const apiClient = useClient();
  return useMutation(async (input: { name: SoundName }) => {
    // This assumes VxScan uses the builtin audio card for both speaker and
    // headphones output.
    // When playing sounds through the server (which involves switching all
    // audio over to the speaker), we first mute the TTS audio to avoid
    // conflicting audio/unintelligible speech.
    ttsAudio.setIsEnabledByUser(false);

    await apiClient.playSound(input);

    ttsAudio.setIsEnabledByUser(ttsWasEnabled.current);
  });
}
