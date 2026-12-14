// GitLab "Job events" webhook -> Codemagic build that runs one GitLab job.
const TAG = "codemagic-mac";
const WORKFLOW = "gitlab-runner-mac";
const BRANCH = "main";

export default {
  async fetch(req, env) {
    if (req.method !== "POST") return new Response("relay up");
    if (req.headers.get("X-Gitlab-Token") !== env.WEBHOOK_SECRET) {
      return new Response("bad token", { status: 401 });
    }

    const ev = await req.json();
    console.log(ev.object_kind, ev.build_status, ev.build_id);
    if (ev.object_kind !== "build" || ev.build_status !== "pending") {
      return new Response(`ignored: ${ev.object_kind}/${ev.build_status}`);
    }

    // The webhook payload has no job tags until a runner picks the job up, so ask the API.
    const jobRes = await fetch(
      `https://gitlab.com/api/v4/projects/${ev.project_id}/jobs/${ev.build_id}`,
      { headers: { "PRIVATE-TOKEN": env.GITLAB_TOKEN } },
    );
    if (!jobRes.ok) {
      const limit = jobRes.headers.get("RateLimit-Name") ?? "";
      return new Response(`gitlab ${jobRes.status} ${limit}: ${(await jobRes.text()).slice(0, 200)}`, { status: 502 });
    }
    const job = await jobRes.json();
    if (!job.tag_list.includes(TAG)) return new Response("not a codemagic job");

    // ponytail: no dedupe store, assumes one pending event per job. Add Workers KV keyed on build_id if duplicates show up.
    const cmRes = await fetch("https://api.codemagic.io/builds", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-auth-token": env.CODEMAGIC_TOKEN },
      body: JSON.stringify({
        appId: env.CODEMAGIC_APP_ID,
        workflowId: WORKFLOW,
        branch: BRANCH,
        labels: [`gl-job-${ev.build_id}`],
      }),
    });
    // Response text shows up in GitLab's webhook "Recent events", handy for debugging.
    return new Response(`codemagic ${cmRes.status}: ${await cmRes.text()}`, {
      status: cmRes.ok ? 200 : 502,
    });
  },
};
