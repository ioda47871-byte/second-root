Connection test for the Second Root reviewer. Use only the crosswalk-gw tools, in this order:

1. cw_read_charter
2. cw_read_file with path "spec.md"
3. cw_read_task

Then call cw_post_result once. brief: one line saying the connection test read the charter, spec.md and the task.
body: the charter's main rules in three lines, the version and sha256 of spec.md as the tool returned them, and the
task's id and status. Do not run shell commands. Do not do the task itself.
