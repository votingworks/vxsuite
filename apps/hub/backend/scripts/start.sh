#!/usr/bin/env bash

node --import @votingworks/tsx-hook ./src/index.ts &
node --import @votingworks/tsx-hook --max-old-space-size=8192 ./src/worker/index.ts
