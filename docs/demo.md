# Safe demo project

`npm run demo` creates a disposable git repository at `demo/relay-demo` with a small failing locale test.

1. Start OpenCode and Relay.
2. Open `demo/relay-demo` in Relay.
3. Run `npm test` in the built-in terminal to see the failure.
4. Create an **Auto** job with this prompt:

   ```text
   Fix formatDate in src/format.js so it uses the requested locale. Keep the existing API.
   Add a regression test for at least one non-US locale and run npm test.
   ```

5. Review the job diff, then **Approve merge** or **Reject branch** under the default landing policy.
6. Delete `demo/relay-demo` or run the script again after removing the folder to reset.

The demo never touches another project, and Relay's real `data/` state is not seeded by this script.
