import { Icons, styled } from '@votingworks/ui';

const Notice = styled.div`
  display: flex;
  align-items: center;
  gap: 0.5rem;
`;

export interface ImageFileInputUnavailableNoticeProps {
  id: string;
  message: string;
  className?: string;
}

export function ImageFileInputUnavailableNotice({
  id,
  message,
  className,
}: ImageFileInputUnavailableNoticeProps): JSX.Element {
  return (
    <Notice className={className}>
      <Icons.Info />
      <span id={id}>{message}</span>
    </Notice>
  );
}
