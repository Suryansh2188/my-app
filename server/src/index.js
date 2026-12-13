import { app } from './app.js';
import { migrate } from './db.js';
import { runJobs } from './jobs.js';

await migrate();
await runJobs();
setInterval(runJobs, 15 * 60_000);

const port = Number(process.env.PORT || 4000);
app.listen(port, () => console.log(`API listening on http://localhost:${port}`));
