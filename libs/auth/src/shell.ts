import { Buffer } from 'node:buffer';
import { spawn } from 'node:child_process';
import type { Stream } from 'node:stream';
import { assert } from '@votingworks/basics';

interface RunCommandOptions {
  /** Data to pipe to the child process's standard input */
  stdin?: Stream | Buffer;
}

/**
 * Runs a shell command asynchronously.
 *
 * The returned promise resolves with the data written to the standard output if the shell
 * command's exit status is 0 and rejects with the data written to both the standard error and
 * standard output otherwise.
 */
export async function runCommand(
  command: string[],
  { stdin }: RunCommandOptions = {}
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    assert(command[0] !== undefined);
    const childProcess = spawn(command[0], command.slice(1));

    const stdoutChunks: Buffer[] = [];
    childProcess.stdout.on('data', (data: Buffer) => {
      stdoutChunks.push(data);
    });

    const stderrChunks: Buffer[] = [];
    childProcess.stderr.on('data', (data: Buffer) => {
      stderrChunks.push(data);
    });

    if (stdin) {
      childProcess.stdin.on('error', (error: NodeJS.ErrnoException) => {
        if (error.code !== 'EPIPE') {
          reject(error);
        }
      });
      if (Buffer.isBuffer(stdin)) {
        childProcess.stdin.end(stdin);
      } else {
        stdin.pipe(childProcess.stdin);
      }
    }

    childProcess.on('close', (code) => {
      const stdout = Buffer.concat(stdoutChunks);
      if (code !== 0) {
        const stderr = Buffer.concat(stderrChunks);
        const errorMessage = [stderr, stdout]
          .map((buffer) => buffer.toString('utf-8'))
          .filter(Boolean)
          .join('\n');
        reject(new Error(errorMessage));
      } else {
        resolve(stdout);
      }
    });
  });
}
