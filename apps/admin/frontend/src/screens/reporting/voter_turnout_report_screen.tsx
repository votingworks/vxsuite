import { useContext } from 'react';
import { LinkButton } from '@votingworks/ui';
import { AppContext } from '../../contexts/app_context.ts';
import { NavigationScreen } from '../../components/navigation_screen.tsx';
import { routerPaths } from '../../router_paths.ts';
import {
  exportVoterTurnoutReportPdf,
  getVoterTurnoutReportPreview,
  printVoterTurnoutReport,
} from '../../api.ts';
import {
  ExportActions,
  reportParentRoutes,
  ReportScreenContainer,
  ReportWarning,
} from '../../components/reporting/shared.tsx';
import { PrintButton } from '../../components/print_button.tsx';
import { PdfViewer } from '../../components/reporting/pdf_viewer.tsx';
import { ExportFileButton } from '../../components/reporting/export_file_button.tsx';
import { generateReportFilename } from '../../utils/reporting.ts';

export const TITLE = 'Voter Turnout Report';

export function VoterTurnoutReportScreen(): JSX.Element {
  const { isOfficialResults } = useContext(AppContext);
  const previewQuery = getVoterTurnoutReportPreview.useQuery();
  const printMutation = printVoterTurnoutReport.useMutation();
  const pdfExportMutation = exportVoterTurnoutReportPdf.useMutation();

  const isPreviewLoading = !previewQuery.isSuccess;
  const disablePdfExport =
    previewQuery.data?.warning?.type === 'content-too-large';

  return (
    <NavigationScreen title={TITLE} parentRoutes={reportParentRoutes} noPadding>
      <ReportScreenContainer>
        <div style={{ padding: '1rem' }}>
          <ExportActions>
            <PrintButton
              disabled={isPreviewLoading || disablePdfExport}
              print={() => printMutation.mutateAsync()}
              variant="primary"
            >
              Print Report
            </PrintButton>{' '}
            <ExportFileButton
              buttonText="Export Report PDF"
              exportMutation={pdfExportMutation}
              exportParameters={{}}
              generateFilename={(sharedFilenameProps) =>
                generateReportFilename({
                  filter: {},
                  groupBy: {},
                  type: 'voter-turnout-report',
                  extension: 'pdf',
                  ...sharedFilenameProps,
                })
              }
              fileType="voter turnout report"
              fileTypeTitle="Voter Turnout Report"
              disabled={isPreviewLoading || disablePdfExport}
            />
            <LinkButton
              icon="Edit"
              to={routerPaths.editRegisteredVoterCounts}
              disabled={isOfficialResults}
            >
              Edit Registered Voters
            </LinkButton>
          </ExportActions>
          {previewQuery.data?.warning && (
            <ReportWarning>This report is too large to export.</ReportWarning>
          )}
        </div>
        <PdfViewer
          loading={previewQuery.isFetching}
          pdfData={previewQuery.data?.pdf}
        />
      </ReportScreenContainer>
    </NavigationScreen>
  );
}
