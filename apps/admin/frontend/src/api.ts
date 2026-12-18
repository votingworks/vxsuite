import React from 'react';
import { assertDefined, deepEqual, fail } from '@votingworks/basics';
import type { Api, ElectionDefinitionApi } from '@votingworks/admin-backend';
import {
  AUTH_STATUS_POLLING_INTERVAL_MS,
  QUERY_CLIENT_DEFAULT_OPTIONS,
  usePollingQuery,
} from '@votingworks/ui';
import {
  QueryClient,
  type QueryKey,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import {
  createElectionDefinitionApi,
  getElectionInfoQueryKey,
  getFinalizeBlockerQueryKey,
  getRegisteredVoterCountsQueryKey,
  listBallotStylesQueryKey,
  listContestsQueryKey,
  listDistrictsQueryKey,
  listPartiesQueryKey,
  listPollingPlacesQueryKey,
  listPrecinctsQueryKey,
} from '@votingworks/election-definition-ui';
import * as grout from '@votingworks/grout';
import type {
  ElectionId,
  LanguageCode,
  NonEnglishLanguageCode,
} from '@votingworks/types';
import type {
  UsbDriveStatus,
  UsbPartitionMountpoint,
} from '@votingworks/usb-drive';
import { DEFAULT_QUERY_REFETCH_INTERVAL } from './utils/globals.ts';

export const PRINTER_STATUS_POLLING_INTERVAL_MS = 100;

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

export type ElectionDefinitionApiClient = grout.Client<ElectionDefinitionApi>;

export function createElectionDefinitionApiClient(): ElectionDefinitionApiClient {
  return grout.createClient<ElectionDefinitionApi>({
    baseUrl: '/api/election-definition',
  });
}

export const ElectionDefinitionApiClientContext = React.createContext<
  ElectionDefinitionApiClient | undefined
>(undefined);

export function useElectionDefinitionApiClient(): ElectionDefinitionApiClient {
  const apiClient = React.useContext(ElectionDefinitionApiClientContext);
  // @coverage-defer
  if (!apiClient) {
    throw new Error('ElectionDefinitionApiClientContext.Provider not found');
  }
  return apiClient;
}

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: QUERY_CLIENT_DEFAULT_OPTIONS,
  });
}

export const getMachineConfig = {
  queryKeyPrefix: 'getMachineConfig',
  queryKey(): QueryKey {
    return [this.queryKeyPrefix];
  },
  useQuery() {
    const apiClient = useApiClient();
    return useQuery(this.queryKey(), () => apiClient.getMachineConfig());
  },
} as const;

export const setMachineMode = {
  useMutation() {
    const apiClient = useApiClient();
    return useMutation(apiClient.setMachineMode);
  },
} as const;

export const getScannerImportCounts = {
  queryKey(): QueryKey {
    return ['getScannerImportCounts'];
  },
  usePollingQuery() {
    const apiClient = useApiClient();
    return usePollingQuery(
      this.queryKey(),
      () => apiClient.getScannerImportCounts(),
      DEFAULT_QUERY_REFETCH_INTERVAL
    );
  },
} as const;

export const getNetworkStatus = {
  queryKey(): QueryKey {
    return ['getNetworkStatus'];
  },
  usePollingQuery({ enabled }: { enabled: boolean } = { enabled: true }) {
    const apiClient = useApiClient();
    return usePollingQuery(
      this.queryKey(),
      () => apiClient.getNetworkStatus(),
      DEFAULT_QUERY_REFETCH_INTERVAL,
      { enabled }
    );
  },
} as const;

export const getIsClientAdjudicationEnabled = {
  queryKey(): QueryKey {
    return ['getIsClientAdjudicationEnabled'];
  },
  usePollingQuery() {
    const apiClient = useApiClient();
    return usePollingQuery(
      this.queryKey(),
      () => apiClient.getIsClientAdjudicationEnabled(),
      DEFAULT_QUERY_REFETCH_INTERVAL
    );
  },
} as const;

export const setIsClientAdjudicationEnabled = {
  useMutation() {
    const apiClient = useApiClient();
    const queryClient = useQueryClient();
    return useMutation(apiClient.setIsClientAdjudicationEnabled, {
      async onSuccess() {
        await queryClient.invalidateQueries(
          getIsClientAdjudicationEnabled.queryKey()
        );
      },
    });
  },
} as const;

// Auth

export const getAuthStatus = {
  queryKeyPrefix: 'getAuthStatus',
  queryKey(): QueryKey {
    return [this.queryKeyPrefix];
  },
  usePollingQuery() {
    const apiClient = useApiClient();
    return usePollingQuery(
      this.queryKey(),
      () => apiClient.getAuthStatus(),
      AUTH_STATUS_POLLING_INTERVAL_MS,
      {
        structuralSharing(oldData, newData) {
          if (!oldData) {
            return newData;
          }

          // Prevent infinite re-renders of the app tree:
          const isUnchanged = deepEqual(oldData, newData);
          return isUnchanged ? oldData : newData;
        },
      }
    );
  },
} as const;

export const checkPin = {
  useMutation() {
    const apiClient = useApiClient();
    const queryClient = useQueryClient();
    return useMutation(apiClient.checkPin, {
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

export const getPrinterStatus = {
  queryKey(): QueryKey {
    return ['getPrinterStatus'];
  },
  usePollingQuery() {
    const apiClient = useApiClient();
    return usePollingQuery(
      this.queryKey(),
      () => apiClient.getPrinterStatus(),
      PRINTER_STATUS_POLLING_INTERVAL_MS
    );
  },
} as const;

// USB

export const getUsbDriveStatus = {
  queryKey(): QueryKey {
    return ['getUsbDriveStatus'];
  },
  useQuery() {
    const apiClient = useApiClient();
    return useQuery(this.queryKey(), () => apiClient.getUsbDriveStatus(), {
      structuralSharing(oldData, newData) {
        if (!oldData) {
          return newData;
        }

        // Prevent unnecessary re-renders of dependent components
        const isUnchanged = deepEqual(oldData, newData);
        return isUnchanged ? oldData : newData;
      },
    });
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

export const formatUsbDrive = {
  useMutation() {
    const apiClient = useApiClient();
    const queryClient = useQueryClient();
    return useMutation(apiClient.formatUsbDrive, {
      async onSuccess() {
        await queryClient.invalidateQueries(getUsbDriveStatus.queryKey());
      },
    });
  },
} as const;

// Backup

export const getBackupDriveStatus = {
  queryKey(): QueryKey {
    return ['getBackupDriveStatus'];
  },
  usePollingQuery() {
    const apiClient = useApiClient();
    return usePollingQuery(
      this.queryKey(),
      () => apiClient.getBackupDriveStatus(),
      DEFAULT_QUERY_REFETCH_INTERVAL
    );
  },
} as const;

export const getLastBackupOnDrive = {
  queryKey(mountpoint?: UsbPartitionMountpoint): QueryKey {
    return ['getLastBackupOnDrive', mountpoint];
  },
  useQuery(backupDriveStatus?: UsbDriveStatus) {
    const apiClient = useApiClient();
    const mountpoint =
      backupDriveStatus?.status === 'mounted'
        ? backupDriveStatus.mountpoint
        : undefined;
    return useQuery(
      this.queryKey(mountpoint),
      () => apiClient.getLastBackupOnDrive(),
      {
        enabled: backupDriveStatus !== undefined,
        // Always fetch fresh since the backup drive could have changed
        cacheTime: 0,
        // When a backup drive is inserted, keep showing the "Insert Backup
        // Drive" UI until we load the query result for the new drive
        keepPreviousData: true,
      }
    );
  },
} as const;

export const getBackupStatus = {
  queryKey(): QueryKey {
    return ['getBackupStatus'];
  },
  usePollingQuery() {
    const apiClient = useApiClient();
    return usePollingQuery(
      this.queryKey(),
      () => apiClient.getBackupStatus(),
      DEFAULT_QUERY_REFETCH_INTERVAL
    );
  },
} as const;

export const startBackup = {
  useMutation() {
    const apiClient = useApiClient();
    const queryClient = useQueryClient();
    return useMutation(apiClient.startBackup, {
      async onSuccess() {
        await queryClient.invalidateQueries(getBackupStatus.queryKey());
      },
    });
  },
} as const;

export const abortBackup = {
  useMutation() {
    const apiClient = useApiClient();
    const queryClient = useQueryClient();
    return useMutation(apiClient.abortBackup, {
      async onSuccess() {
        await queryClient.invalidateQueries(getBackupStatus.queryKey());
      },
    });
  },
} as const;

export const finishBackup = {
  useMutation() {
    const apiClient = useApiClient();
    const queryClient = useQueryClient();
    return useMutation(apiClient.finishBackup, {
      async onSuccess() {
        await queryClient.invalidateQueries(getBackupStatus.queryKey());
      },
    });
  },
} as const;

export const rebootInRestoreMode = {
  useMutation() {
    const apiClient = useApiClient();
    return useMutation(apiClient.rebootInRestoreMode);
  },
} as const;

// Queries

type QueryInput<Method extends keyof ApiClient> = Parameters<
  ApiClient[Method]
>[0];

export const getCurrentElectionMetadata = {
  queryKey(): QueryKey {
    return ['getCurrentElectionMetadata'];
  },
  useQuery() {
    const apiClient = useApiClient();
    return useQuery(this.queryKey(), () =>
      apiClient.getCurrentElectionMetadata()
    );
  },
} as const;

export const listCastVoteRecordFilesOnUsb = {
  queryKey(usbPath?: UsbPartitionMountpoint): QueryKey {
    return ['listCastVoteRecordFilesOnUsb', usbPath];
  },
  useQuery(usb: UsbDriveStatus) {
    const apiClient = useApiClient();
    const path = usb.status === 'mounted' ? usb.mountpoint : undefined;

    return useQuery(
      this.queryKey(path),
      () => apiClient.listCastVoteRecordFilesOnUsb(),
      { enabled: usb.status === 'mounted', refetchOnMount: true, staleTime: 0 }
    );
  },
} as const;

export const getCastVoteRecordFiles = {
  queryKey(): QueryKey {
    return ['getCastVoteRecordFiles'];
  },
  useQuery() {
    const apiClient = useApiClient();
    return useQuery(this.queryKey(), () => apiClient.getCastVoteRecordFiles());
  },
} as const;

export const getCastVoteRecordFileMode = {
  queryKey(): QueryKey {
    return ['getCastVoteRecordFileMode'];
  },
  useQuery() {
    const apiClient = useApiClient();
    return useQuery(this.queryKey(), () =>
      apiClient.getCastVoteRecordFileMode()
    );
  },
} as const;

interface BallotAdjudicationQueueInput {
  escalatedOnly?: boolean;
}

export const getBallotAdjudicationQueue = {
  queryKey(input?: BallotAdjudicationQueueInput): QueryKey {
    return input?.escalatedOnly
      ? ['getBallotAdjudicationQueue', input]
      : ['getBallotAdjudicationQueue'];
  },
  useQuery(input: BallotAdjudicationQueueInput) {
    const apiClient = useApiClient();
    return useQuery(this.queryKey(input), () =>
      input.escalatedOnly
        ? apiClient.getBallotAdjudicationQueue(input)
        : apiClient.getBallotAdjudicationQueue()
    );
  },
} as const;

export const getBallotAdjudicationQueueMetadata = {
  queryKey(): QueryKey {
    return ['getBallotAdjudicationQueueMetadata'];
  },
  usePollingQuery() {
    const apiClient = useApiClient();
    return usePollingQuery(
      this.queryKey(),
      () => apiClient.getBallotAdjudicationQueueMetadata(),
      DEFAULT_QUERY_REFETCH_INTERVAL,
      { staleTime: 0 }
    );
  },
} as const;

export const getNextCvrIdForBallotAdjudication = {
  queryKey(input?: BallotAdjudicationQueueInput): QueryKey {
    return input?.escalatedOnly
      ? ['getNextCvrIdForBallotAdjudication', input]
      : ['getNextCvrIdForBallotAdjudication'];
  },
  useQuery(input: BallotAdjudicationQueueInput) {
    const apiClient = useApiClient();
    return useQuery(
      this.queryKey(input),
      () =>
        input.escalatedOnly
          ? apiClient.getNextCvrIdForBallotAdjudication(input)
          : apiClient.getNextCvrIdForBallotAdjudication(),
      {
        cacheTime: 0,
        staleTime: 0,
      }
    );
  },
} as const;

type GetBallotImages = QueryInput<'getBallotImages'>;
export const getBallotImages = {
  queryKey(input?: GetBallotImages): QueryKey {
    // @coverage-defer
    return input ? ['getBallotImages', input.cvrId] : ['getBallotImages'];
  },
  useQuery(input?: GetBallotImages) {
    const apiClient = useApiClient();
    return useQuery(
      this.queryKey(input),
      input
        ? () =>
            apiClient.getBallotImages({
              cvrId: input.cvrId,
            })
        : // @coverage-exclude
          () => fail('input is required'),
      { enabled: !!input, keepPreviousData: true }
    );
  },
  // @coverage-defer
  usePrefetch() {
    const apiClient = useApiClient();
    const queryClient = useQueryClient();
    return (input: GetBallotImages) =>
      queryClient.prefetchQuery({
        queryKey: getBallotImages.queryKey(input),
        queryFn: () => apiClient.getBallotImages(input),
      });
  },
} as const;

type GetWriteInCandidatesInput = QueryInput<'getWriteInCandidates'>;
export const getWriteInCandidates = {
  queryKey(input?: GetWriteInCandidatesInput): QueryKey {
    return input ? ['getWriteInCandidates', input] : ['getWriteInCandidates'];
  },
  usePollingQuery(
    input?: GetWriteInCandidatesInput,
    options: { enabled: boolean } = { enabled: true }
  ) {
    const apiClient = useApiClient();
    return usePollingQuery(
      this.queryKey(input),
      () => apiClient.getWriteInCandidates(input),
      DEFAULT_QUERY_REFETCH_INTERVAL,
      {
        staleTime: 0,
        ...options,
      }
    );
  },
} as const;

export const getQualifiedWriteInCandidates = {
  queryKey(): QueryKey {
    return ['getQualifiedWriteInCandidates'];
  },
  useQuery() {
    const apiClient = useApiClient();
    return useQuery(this.queryKey(), () =>
      apiClient.getQualifiedWriteInCandidates()
    );
  },
} as const;

export const updateQualifiedWriteInCandidates = {
  useMutation() {
    const apiClient = useApiClient();
    const queryClient = useQueryClient();
    return useMutation(apiClient.updateQualifiedWriteInCandidates, {
      async onSuccess() {
        await invalidateWriteInQueries(queryClient);
        await queryClient.invalidateQueries(
          getBallotAdjudicationQueueMetadata.queryKey()
        );
        await queryClient.invalidateQueries(
          getBallotAdjudicationQueue.queryKey()
        );
        await queryClient.invalidateQueries(
          getNextCvrIdForBallotAdjudication.queryKey()
        );
      },
    });
  },
} as const;

export const getSystemSettings = {
  queryKey(): QueryKey {
    return ['getSystemSettings'];
  },
  useQuery() {
    const apiClient = useApiClient();
    return useQuery(this.queryKey(), () => apiClient.getSystemSettings());
  },
} as const;

type GetLiveResultsReportingUrlInput = QueryInput<'getLiveResultsReportingUrl'>;
export const getLiveResultsReportingUrl = {
  queryKeyPrefix: 'getLiveResultsReportingUrl',
  queryKey(input?: GetLiveResultsReportingUrlInput): QueryKey {
    return input ? [this.queryKeyPrefix, input] : [this.queryKeyPrefix];
  },
  useQuery(input?: GetLiveResultsReportingUrlInput) {
    const apiClient = useApiClient();
    return useQuery(
      this.queryKey(input),
      input
        ? () => apiClient.getLiveResultsReportingUrl(input)
        : // @coverage-exclude
          () => fail('input is required'),
      {
        enabled: !!input,
        // Handle signing failures (e.g. results too large for QR codes)
        // inline on the screen instead of escalating to the error boundary.
        useErrorBoundary: false,
      }
    );
  },
} as const;

export const getLiveReportsPollingPlaces = {
  queryKey(): QueryKey {
    return ['getLiveReportsPollingPlaces'];
  },
  useQuery() {
    const apiClient = useApiClient();
    return useQuery(this.queryKey(), () =>
      apiClient.getLiveReportsPollingPlaces()
    );
  },
} as const;

type GetManualResultsInput = QueryInput<'getManualResults'>;
export const getManualResults = {
  queryKey(input?: GetManualResultsInput): QueryKey {
    return input ? ['getManualResults', input] : ['getManualResults'];
  },
  useQuery(input: GetManualResultsInput) {
    const apiClient = useApiClient();
    return useQuery(this.queryKey(input), () =>
      apiClient.getManualResults(input)
    );
  },
} as const;

export const getManualResultsMetadata = {
  queryKey(): QueryKey {
    return ['getManualResultsMetadata'];
  },
  useQuery() {
    const apiClient = useApiClient();
    return useQuery(this.queryKey(), () =>
      apiClient.getManualResultsMetadata()
    );
  },
} as const;

export const getTotalBallotCount = {
  queryKey(): QueryKey {
    return ['getTotalBallotCount'];
  },
  useQuery() {
    const apiClient = useApiClient();
    return useQuery(this.queryKey(), () => apiClient.getTotalBallotCount());
  },
} as const;

export const getScannerBatches = {
  queryKey(): QueryKey {
    return ['getScannerBatches'];
  },
  useQuery() {
    const apiClient = useApiClient();
    return useQuery(this.queryKey(), () => apiClient.getScannerBatches());
  },
} as const;

export const listPotentialElectionPackagesOnUsbDrive = {
  // Refetch if USB drive status changes
  queryKey(usbDriveStatus: UsbDriveStatus): QueryKey {
    return ['listPotentialElectionPackagesOnUsbDrive', usbDriveStatus];
  },
  useQuery(usbDriveStatus: UsbDriveStatus) {
    const apiClient = useApiClient();
    return useQuery(
      this.queryKey(usbDriveStatus),
      () => apiClient.listPotentialElectionPackagesOnUsbDrive(),
      // Don't reuse stale data (e.g. from the last mounted USB drive)
      { staleTime: 0 }
    );
  },
} as const;

type GetTallyReportPreviewInput = QueryInput<'getTallyReportPreview'>;
export const getTallyReportPreview = {
  queryKey(input?: GetTallyReportPreviewInput): QueryKey {
    // @coverage-defer
    return input ? ['getTallyReportPreview', input] : ['getTallyReportPreview'];
  },
  useQuery(
    input: GetTallyReportPreviewInput,
    // @coverage-defer
    options: { enabled: boolean } = { enabled: true }
  ) {
    const apiClient = useApiClient();
    return useQuery(
      this.queryKey(input),
      () => apiClient.getTallyReportPreview(input),
      // We avoid caching previews because cache invalidation for reports is
      // tricky and therefore risky. The benefit is also minimal because the
      // backend is already caching its most expensive computations.
      {
        cacheTime: 0,
        staleTime: 0,
        refetchOnWindowFocus: false,
        ...options,
      }
    );
  },
} as const;

type GetBallotCountReportPreviewInput =
  QueryInput<'getBallotCountReportPreview'>;
export const getBallotCountReportPreview = {
  queryKey(input?: GetBallotCountReportPreviewInput): QueryKey {
    // @coverage-defer
    return input
      ? ['getBallotCountReportPreview', input]
      : ['getBallotCountReportPreview'];
  },
  useQuery(
    input: GetBallotCountReportPreviewInput,
    // @coverage-defer
    options: { enabled: boolean } = { enabled: true }
  ) {
    const apiClient = useApiClient();
    return useQuery(
      this.queryKey(input),
      () => apiClient.getBallotCountReportPreview(input),
      // We avoid caching previews because cache invalidation for reports is
      // tricky and therefore risky. The benefit is also minimal because the
      // backend is already caching its most expensive computations.
      {
        cacheTime: 0,
        staleTime: 0,
        refetchOnWindowFocus: false,
        ...options,
      }
    );
  },
} as const;

export const getWriteInAdjudicationReportPreview = {
  queryKey(): QueryKey {
    return ['getWriteInAdjudicationReportPreview'];
  },
  useQuery() {
    const apiClient = useApiClient();
    return useQuery(
      this.queryKey(),
      () => apiClient.getWriteInAdjudicationReportPreview(),
      // We avoid caching previews because cache invalidation for reports is
      // tricky and therefore risky. The benefit is also minimal because the
      // backend is already caching its most expensive computations.
      {
        cacheTime: 0,
        staleTime: 0,
        refetchOnWindowFocus: false,
      }
    );
  },
} as const;

export const getMostRecentPrinterDiagnostic = {
  queryKey(): QueryKey {
    return ['getDiagnosticRecords'];
  },
  useQuery() {
    const apiClient = useApiClient();
    return useQuery(this.queryKey(), () =>
      apiClient.getMostRecentPrinterDiagnostic()
    );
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

// Grouped Invalidations

function invalidateCastVoteRecordQueries(
  queryClient: QueryClient,
  {
    adjudicationQueueRefetchType = 'active',
  }: { adjudicationQueueRefetchType?: 'active' | 'none' } = {}
) {
  return Promise.all([
    // cast vote record endpoints
    queryClient.invalidateQueries(getCastVoteRecordFileMode.queryKey()),
    queryClient.invalidateQueries(getCastVoteRecordFiles.queryKey()),

    // scanner batches are generated from cast vote records
    queryClient.invalidateQueries(getScannerBatches.queryKey()),

    // total ballot count may be affected
    queryClient.invalidateQueries(getTotalBallotCount.queryKey()),

    // live reports polling places and any signed live-results URLs depend
    // on the loaded CVR batches
    queryClient.resetQueries(getLiveReportsPollingPlaces.queryKey()),
    queryClient.resetQueries(getLiveResultsReportingUrl.queryKey()),

    // ballot adjudication queues
    queryClient.invalidateQueries(getBallotAdjudicationQueue.queryKey(), {
      refetchType: adjudicationQueueRefetchType,
    }),
    queryClient.invalidateQueries(
      getBallotAdjudicationQueueMetadata.queryKey()
    ),
    queryClient.invalidateQueries(getNextCvrIdForBallotAdjudication.queryKey()),
  ]);
}

function invalidateWriteInQueries(queryClient: QueryClient) {
  const invalidations = [
    queryClient.invalidateQueries(getWriteInCandidates.queryKey()),
    queryClient.invalidateQueries(getQualifiedWriteInCandidates.queryKey()),
  ];

  return Promise.all(invalidations);
}

function invalidateManualResultsQueries(queryClient: QueryClient) {
  return Promise.all([
    // manual results queries
    queryClient.invalidateQueries(getManualResults.queryKey()),
    queryClient.invalidateQueries(getManualResultsMetadata.queryKey()),

    // total ballot count may be affected
    queryClient.invalidateQueries(getTotalBallotCount.queryKey()),

    // live reports polling places and any signed live-results URLs depend
    // on the loaded CVR batches
    queryClient.resetQueries(getLiveReportsPollingPlaces.queryKey()),
    queryClient.resetQueries(getLiveResultsReportingUrl.queryKey()),
  ]);
}

// Mutations

async function invalidateConfiguredElectionPackageQueries(
  queryClient: QueryClient
): Promise<void> {
  await queryClient.invalidateQueries(getCurrentElectionMetadata.queryKey());
  await queryClient.invalidateQueries(getSystemSettings.queryKey());
}

export const configure = {
  useMutation() {
    const apiClient = useApiClient();
    const queryClient = useQueryClient();
    return useMutation(apiClient.configure, {
      async onSuccess() {
        await invalidateConfiguredElectionPackageQueries(queryClient);
        await invalidateElectionListQueries(queryClient);
      },
    });
  },
} as const;

export const unconfigure = {
  useMutation() {
    const apiClient = useApiClient();
    const queryClient = useQueryClient();
    return useMutation(apiClient.unconfigure, {
      async onSuccess() {
        // If we configure with a different election, any data in the cache will
        // correspond to the previous election, so we don't just invalidate, but
        // reset all queries to clear their cached data, since invalidated
        // queries may still return stale data while refetching.
        await queryClient.resetQueries();
      },
    });
  },
} as const;

export const markResultsOfficial = {
  useMutation() {
    const apiClient = useApiClient();
    const queryClient = useQueryClient();
    return useMutation(apiClient.markResultsOfficial, {
      async onSuccess() {
        await queryClient.invalidateQueries(
          getCurrentElectionMetadata.queryKey()
        );
      },
    });
  },
} as const;

export const revertResultsToUnofficial = {
  useMutation() {
    const apiClient = useApiClient();
    const queryClient = useQueryClient();
    return useMutation(apiClient.revertResultsToUnofficial, {
      async onSuccess() {
        await queryClient.invalidateQueries(
          getCurrentElectionMetadata.queryKey()
        );
      },
    });
  },
} as const;

export const clearCastVoteRecordFiles = {
  useMutation() {
    const apiClient = useApiClient();
    const queryClient = useQueryClient();
    return useMutation(apiClient.clearCastVoteRecordFiles, {
      async onSuccess() {
        return Promise.all([
          invalidateCastVoteRecordQueries(queryClient),
          invalidateWriteInQueries(queryClient),
          queryClient.invalidateQueries(getCurrentElectionMetadata.queryKey()),
        ]);
      },
    });
  },
} as const;

export const deleteCvrFile = {
  useMutation() {
    const apiClient = useApiClient();
    const queryClient = useQueryClient();
    return useMutation(apiClient.deleteCvrFile, {
      async onSuccess() {
        return Promise.all([
          invalidateCastVoteRecordQueries(queryClient),
          invalidateWriteInQueries(queryClient),
        ]);
      },
    });
  },
} as const;

export const getCastVoteRecordsDataVersion = {
  queryKey(): QueryKey {
    return ['getCastVoteRecordsDataVersion'];
  },
  usePollingQuery() {
    const apiClient = useApiClient();
    return usePollingQuery(
      this.queryKey(),
      () => apiClient.getCastVoteRecordsDataVersion(),
      DEFAULT_QUERY_REFETCH_INTERVAL
    );
  },
} as const;

/**
 * Invalidates everything derived from cast vote records. Exposed for the
 * refresher that reacts to server-side (network) imports, which have no
 * frontend mutation to hang invalidation on.
 */
export async function invalidateCastVoteRecordDerivedQueries(
  queryClient: QueryClient
): Promise<void> {
  await invalidateCastVoteRecordQueries(queryClient, {
    adjudicationQueueRefetchType: 'none',
  });
  await invalidateWriteInQueries(queryClient);
}

export const addCastVoteRecordFile = {
  useMutation() {
    const apiClient = useApiClient();
    const queryClient = useQueryClient();
    return useMutation(apiClient.addCastVoteRecordFile, {
      async onSuccess() {
        await invalidateCastVoteRecordQueries(queryClient);
        await invalidateWriteInQueries(queryClient);
      },
    });
  },
} as const;

export const importElectionResultsReportingFile = {
  useMutation() {
    const apiClient = useApiClient();
    const queryClient = useQueryClient();
    return useMutation(apiClient.importElectionResultsReportingFile, {
      async onSuccess() {
        // The backend treats ERR files like manual results
        await invalidateManualResultsQueries(queryClient);
        await invalidateWriteInQueries(queryClient);
      },
    });
  },
} as const;

export const setManualResults = {
  useMutation() {
    const apiClient = useApiClient();
    const queryClient = useQueryClient();
    return useMutation(apiClient.setManualResults, {
      async onSuccess() {
        await invalidateManualResultsQueries(queryClient);
        await invalidateWriteInQueries(queryClient);
      },
    });
  },
} as const;

export const deleteAllManualResults = {
  useMutation() {
    const apiClient = useApiClient();
    const queryClient = useQueryClient();
    return useMutation(apiClient.deleteAllManualResults, {
      async onSuccess() {
        await invalidateManualResultsQueries(queryClient);
        await queryClient.invalidateQueries(getWriteInCandidates.queryKey());
      },
    });
  },
} as const;

export const deleteManualResults = {
  useMutation() {
    const apiClient = useApiClient();
    const queryClient = useQueryClient();
    return useMutation(apiClient.deleteManualResults, {
      async onSuccess() {
        await invalidateManualResultsQueries(queryClient);
        await queryClient.invalidateQueries(getWriteInCandidates.queryKey());
      },
    });
  },
} as const;

export const adjudicateCvr = {
  useMutation() {
    const apiClient = useApiClient();
    const queryClient = useQueryClient();
    return useMutation(apiClient.adjudicateCvr, {
      async onSuccess() {
        await Promise.all([
          invalidateWriteInQueries(queryClient),
          queryClient.invalidateQueries(getBallotAdjudicationQueue.queryKey()),
          queryClient.invalidateQueries(
            getBallotAdjudicationQueueMetadata.queryKey()
          ),
        ]);
      },
    });
  },
} as const;

export const claimAndLoadBallot = {
  useMutation() {
    const apiClient = useApiClient();
    return useMutation(apiClient.claimAndLoadBallot, {});
  },
} as const;

export const releaseBallotAdjudicationClaim = {
  useMutation() {
    const apiClient = useApiClient();
    return useMutation(apiClient.releaseBallotAdjudicationClaim);
  },
} as const;

export const getElectionPackageSize = {
  queryKey(): QueryKey {
    return ['getElectionPackageSize'];
  },
  useQuery(options: { enabled: boolean }) {
    const apiClient = useApiClient();
    return useQuery(
      this.queryKey(),
      () => apiClient.getElectionPackageSize(),
      options
    );
  },
} as const;

export const saveElectionPackageToUsb = {
  useMutation() {
    const apiClient = useApiClient();
    return useMutation(apiClient.saveElectionPackageToUsb);
  },
} as const;

export const printTallyReport = {
  useMutation() {
    const apiClient = useApiClient();
    return useMutation(apiClient.printTallyReport);
  },
} as const;

export const exportTallyReportPdf = {
  useMutation() {
    const apiClient = useApiClient();
    return useMutation(apiClient.exportTallyReportPdf);
  },
} as const;

export const exportTallyReportCsv = {
  useMutation() {
    const apiClient = useApiClient();
    return useMutation(apiClient.exportTallyReportCsv);
  },
} as const;

export const exportCdfElectionResultsReport = {
  useMutation() {
    const apiClient = useApiClient();
    return useMutation(apiClient.exportCdfElectionResultsReport);
  },
} as const;

export const printBallotCountReport = {
  useMutation() {
    const apiClient = useApiClient();
    return useMutation(apiClient.printBallotCountReport);
  },
} as const;

export const exportBallotCountReportPdf = {
  useMutation() {
    const apiClient = useApiClient();
    return useMutation(apiClient.exportBallotCountReportPdf);
  },
} as const;

export const exportBallotCountReportCsv = {
  useMutation() {
    const apiClient = useApiClient();
    return useMutation(apiClient.exportBallotCountReportCsv);
  },
} as const;

export const printWriteInAdjudicationReport = {
  useMutation() {
    const apiClient = useApiClient();
    return useMutation(apiClient.printWriteInAdjudicationReport);
  },
} as const;

export const exportWriteInAdjudicationReportPdf = {
  useMutation() {
    const apiClient = useApiClient();
    return useMutation(apiClient.exportWriteInAdjudicationReportPdf);
  },
} as const;

export const getWriteInImageReportPreview = {
  queryKey(contestId: string): QueryKey {
    return ['getWriteInImageReportPreview', contestId];
  },
  useQuery(contestId?: string) {
    const apiClient = useApiClient();
    return useQuery(
      contestId ? this.queryKey(contestId) : ['getWriteInImageReportPreview'],
      // @coverage-exclude
      () =>
        contestId
          ? apiClient.getWriteInImageReportPreview({ contestId })
          : fail('contestId is required'),
      {
        enabled: !!contestId,
        cacheTime: 0,
        staleTime: 0,
        refetchOnWindowFocus: false,
      }
    );
  },
} as const;

export const printWriteInImageReport = {
  useMutation() {
    const apiClient = useApiClient();
    return useMutation((input: { contestId: string }) =>
      apiClient.printWriteInImageReport(input)
    );
  },
} as const;

export const exportWriteInImageReportPdf = {
  useMutation() {
    const apiClient = useApiClient();
    return useMutation((input: { contestId: string; filename: string }) =>
      apiClient.exportWriteInImageReportPdf(input)
    );
  },
} as const;

export const getRegisteredVoterCounts = {
  queryKey(): QueryKey {
    return ['getRegisteredVoterCounts'];
  },
  useQuery() {
    const apiClient = useApiClient();
    return useQuery(this.queryKey(), () =>
      apiClient.getRegisteredVoterCounts()
    );
  },
} as const;

export const updateRegisteredVoterCountsAfterConfiguration = {
  useMutation() {
    const apiClient = useApiClient();
    const queryClient = useQueryClient();
    return useMutation(
      apiClient.updateRegisteredVoterCountsAfterConfiguration,
      {
        async onSuccess() {
          await queryClient.invalidateQueries(
            getRegisteredVoterCounts.queryKey()
          );
        },
      }
    );
  },
} as const;

export const getVoterTurnoutReportPreview = {
  queryKey(): QueryKey {
    return ['getVoterTurnoutReportPreview'];
  },
  useQuery() {
    const apiClient = useApiClient();
    return useQuery(
      this.queryKey(),
      () => apiClient.getVoterTurnoutReportPreview(),
      {
        cacheTime: 0,
        staleTime: 0,
        refetchOnWindowFocus: false,
      }
    );
  },
} as const;

export const printVoterTurnoutReport = {
  useMutation() {
    const apiClient = useApiClient();
    return useMutation(apiClient.printVoterTurnoutReport);
  },
} as const;

export const exportVoterTurnoutReportPdf = {
  useMutation() {
    const apiClient = useApiClient();
    return useMutation(apiClient.exportVoterTurnoutReportPdf);
  },
} as const;

export const addDiagnosticRecord = {
  useMutation() {
    const queryClient = useQueryClient();
    const apiClient = useApiClient();
    return useMutation(apiClient.addDiagnosticRecord, {
      async onSuccess() {
        await queryClient.invalidateQueries(
          getMostRecentPrinterDiagnostic.queryKey()
        );
      },
    });
  },
} as const;

export const printTestPage = {
  useMutation() {
    const apiClient = useApiClient();
    return useMutation(apiClient.printTestPage);
  },
} as const;

export const saveReadinessReport = {
  useMutation() {
    const apiClient = useApiClient();
    return useMutation(apiClient.saveReadinessReport);
  },
} as const;

export const getCandidateOrderings = {
  queryKey(p: { ballotStyleGroupId: string }): QueryKey {
    return ['getCandidateOrderings', p.ballotStyleGroupId];
  },
  useQuery(p: { ballotStyleGroupId: string }) {
    const apiClient = useApiClient();
    return useQuery(this.queryKey(p), () => apiClient.getCandidateOrderings(p));
  },
} as const;

export const getMaxSheetsPerBallot = {
  queryKey(): QueryKey {
    return ['getMaxSheetsPerBallot'];
  },
  useQuery() {
    const apiClient = useApiClient();
    return useQuery(this.queryKey(), () => apiClient.getMaxSheetsPerBallot());
  },
} as const;

export const isElectionDefinitionEnabled = {
  queryKey(): QueryKey {
    return ['isElectionDefinitionEnabled'];
  },
  useQuery(options: { enabled: boolean }) {
    const apiClient = useApiClient();
    return useQuery(
      this.queryKey(),
      () => apiClient.isElectionDefinitionEnabled(),
      options
    );
  },
} as const;

export const getCurrentInProgressElection = {
  queryKey(): QueryKey {
    return ['getCurrentInProgressElection'];
  },
  useQuery(options: { enabled?: boolean } = {}) {
    const apiClient = useElectionDefinitionApiClient();
    return useQuery(
      this.queryKey(),
      () => apiClient.getCurrentInProgressElection(),
      options
    );
  },
} as const;

export const getTranslations = {
  queryKey(
    electionId: ElectionId,
    languageCode?: NonEnglishLanguageCode
  ): QueryKey {
    return languageCode
      ? ['getTranslations', electionId, languageCode]
      : ['getTranslations', electionId];
  },
  useQuery(electionId: ElectionId, languageCode: NonEnglishLanguageCode) {
    const apiClient = useElectionDefinitionApiClient();
    return useQuery(this.queryKey(electionId, languageCode), () =>
      apiClient.getTranslations({ electionId, languageCode })
    );
  },
} as const;

export const getAudioStrings = {
  queryKey(electionId: ElectionId, languageCode?: LanguageCode): QueryKey {
    return languageCode
      ? ['getAudioStrings', electionId, languageCode]
      : ['getAudioStrings', electionId];
  },
  useQuery(electionId: ElectionId, languageCode: LanguageCode) {
    const apiClient = useElectionDefinitionApiClient();
    return useQuery(this.queryKey(electionId, languageCode), () =>
      apiClient.getAudioStrings({ electionId, languageCode })
    );
  },
} as const;

export const getAudioClip = {
  queryKey(
    electionId: ElectionId,
    languageCode?: LanguageCode,
    key?: string
  ): QueryKey {
    if (!languageCode) return ['getAudioClip', electionId];
    if (!key) return ['getAudioClip', electionId, languageCode];
    return ['getAudioClip', electionId, languageCode, key];
  },
  useQuery(electionId: ElectionId, languageCode: LanguageCode, key: string) {
    const apiClient = useElectionDefinitionApiClient();
    return useQuery(
      this.queryKey(electionId, languageCode, key),
      async () =>
        (await apiClient.getAudioClip({ electionId, languageCode, key })) ??
        null
    );
  },
} as const;

async function invalidateElectionQueries(
  queryClient: QueryClient,
  electionId: ElectionId
): Promise<void> {
  await Promise.all([
    queryClient.invalidateQueries(getCurrentInProgressElection.queryKey()),
    queryClient.invalidateQueries(getElectionInfoQueryKey(electionId)),
    queryClient.invalidateQueries(listDistrictsQueryKey(electionId)),
    queryClient.invalidateQueries(listPartiesQueryKey(electionId)),
    queryClient.invalidateQueries(listContestsQueryKey(electionId)),
    queryClient.invalidateQueries(listPrecinctsQueryKey(electionId)),
    queryClient.invalidateQueries(getRegisteredVoterCountsQueryKey(electionId)),
    queryClient.invalidateQueries(listPollingPlacesQueryKey(electionId)),
    queryClient.invalidateQueries(listBallotStylesQueryKey(electionId)),
    queryClient.invalidateQueries(getTranslations.queryKey(electionId)),
    queryClient.invalidateQueries(getAudioStrings.queryKey(electionId)),
    queryClient.invalidateQueries(getAudioClip.queryKey(electionId)),
    queryClient.invalidateQueries(getFinalizeBlockerQueryKey(electionId)),
  ]);
}

async function invalidateElectionListQueries(
  queryClient: QueryClient
): Promise<void> {
  await queryClient.invalidateQueries(getCurrentInProgressElection.queryKey());
}

export const electionDefinitionApi = createElectionDefinitionApi(
  useElectionDefinitionApiClient,
  { invalidateElectionQueries, invalidateElectionListQueries }
);

export const createInProgressElection = {
  useMutation() {
    const apiClient = useElectionDefinitionApiClient();
    const queryClient = useQueryClient();
    return useMutation(apiClient.createInProgressElection, {
      async onSuccess() {
        await queryClient.invalidateQueries(
          getCurrentInProgressElection.queryKey()
        );
      },
    });
  },
} as const;

export const printBallotPreviewPdf = {
  useMutation() {
    const apiClient = useElectionDefinitionApiClient();
    return useMutation(apiClient.printBallotPreviewPdf);
  },
} as const;

export const saveBallotPreviewPdf = {
  useMutation() {
    const apiClient = useElectionDefinitionApiClient();
    return useMutation(apiClient.saveBallotPreviewPdf);
  },
} as const;

const ELECTION_DEFINITION_ACCESS_ERRORS: readonly string[] = [
  'auth:forbidden',
  'election-definition:disabled',
];

function isElectionDefinitionAccessError(error: unknown): boolean {
  return (
    error instanceof grout.UserError &&
    ELECTION_DEFINITION_ACCESS_ERRORS.includes(error.message)
  );
}

export const getElectionPackageRenderingStatus = {
  queryKey(electionId?: ElectionId): QueryKey {
    return ['getElectionPackageRenderingStatus', electionId];
  },
  useQuery(electionId: ElectionId) {
    const apiClient = useElectionDefinitionApiClient();
    return useQuery(this.queryKey(electionId), () =>
      apiClient.getElectionPackageRenderingStatus({ electionId })
    );
  },
  usePollingQuery(electionId?: ElectionId) {
    const apiClient = useElectionDefinitionApiClient();
    const queryClient = useQueryClient();
    return usePollingQuery(
      this.queryKey(electionId),
      () =>
        apiClient.getElectionPackageRenderingStatus({
          electionId: assertDefined(electionId),
        }),
      (electionPackage) =>
        electionPackage?.status === 'building'
          ? DEFAULT_QUERY_REFETCH_INTERVAL
          : false,
      {
        enabled: electionId !== undefined,
        useErrorBoundary: (error) => !isElectionDefinitionAccessError(error),
        async onSuccess(electionPackage) {
          if (electionPackage?.status === 'succeeded') {
            await invalidateConfiguredElectionPackageQueries(queryClient);
          }
        },
      }
    );
  },
} as const;

export const finalizeElection = {
  useMutation() {
    const apiClient = useElectionDefinitionApiClient();
    const queryClient = useQueryClient();
    return useMutation(apiClient.finalizeElection, {
      async onSuccess(_, { electionId }) {
        await queryClient.invalidateQueries(
          getElectionPackageRenderingStatus.queryKey(electionId)
        );
      },
    });
  },
} as const;

export const saveElectionPackageBallots = {
  useMutation() {
    const apiClient = useElectionDefinitionApiClient();
    return useMutation(apiClient.saveElectionPackageBallots);
  },
} as const;

export const createInProgressElectionFromFile = {
  useMutation() {
    const apiClient = useElectionDefinitionApiClient();
    const queryClient = useQueryClient();
    return useMutation(apiClient.createInProgressElectionFromFile, {
      async onSuccess() {
        await queryClient.invalidateQueries(
          getCurrentInProgressElection.queryKey()
        );
      },
    });
  },
} as const;

export const saveTranslationsFile = {
  useMutation() {
    const apiClient = useElectionDefinitionApiClient();
    return useMutation(apiClient.saveTranslationsFile);
  },
} as const;

export const saveAudioFiles = {
  useMutation() {
    const apiClient = useElectionDefinitionApiClient();
    return useMutation(apiClient.saveAudioFiles);
  },
} as const;

export const loadAudioFiles = {
  useMutation() {
    const apiClient = useElectionDefinitionApiClient();
    const queryClient = useQueryClient();
    return useMutation(apiClient.loadAudioFiles, {
      async onSuccess(_, { electionId, languageCode }) {
        await Promise.all([
          queryClient.invalidateQueries(
            getAudioStrings.queryKey(electionId, languageCode)
          ),
          queryClient.invalidateQueries(
            getAudioClip.queryKey(electionId, languageCode)
          ),
        ]);
      },
    });
  },
} as const;

export const loadTranslationsFile = {
  useMutation() {
    const apiClient = useElectionDefinitionApiClient();
    const queryClient = useQueryClient();
    return useMutation(apiClient.loadTranslationsFile, {
      async onSuccess(_, { electionId, languageCode }) {
        await Promise.all([
          queryClient.invalidateQueries(
            getTranslations.queryKey(electionId, languageCode)
          ),
          queryClient.invalidateQueries(
            getAudioStrings.queryKey(electionId, languageCode)
          ),
          queryClient.invalidateQueries(
            getAudioClip.queryKey(electionId, languageCode)
          ),
        ]);
      },
    });
  },
} as const;
