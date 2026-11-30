const { setTimeout } = require('node:timers/promises');

module.exports = async function verifyVercel({ github, context, core }) {
  const expected = ['Vercel – property-insiders', 'Vercel – property-insiders-c4ld'];
  const sha = process.env.DEPLOY_SHA;

  for (let attempt = 0; attempt < 32; attempt += 1) {
    const { data } = await github.rest.repos.getCombinedStatusForRef({
      ...context.repo,
      ref: sha,
    });
    const results = expected.map((name) =>
      data.statuses.find((status) => status.context === name),
    );
    if (results.every((status) => status?.state === 'success')) {
      for (const status of results) core.info(`${status.context}: ${status.target_url}`);
      return;
    }
    if (results.some((status) => ['error', 'failure'].includes(status?.state))) {
      throw new Error('A Vercel project reported a deployment failure for ' + sha);
    }
    if (attempt < 31) await setTimeout(15000);
  }
  throw new Error('Timed out waiting for both Vercel projects for ' + sha);
};
