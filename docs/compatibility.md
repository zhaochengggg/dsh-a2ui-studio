# DSH compatibility policy

Version `0.3.5` declares `>=0.2.1-alpha.1 <0.3.0-0 || >=0.3.0-alpha.1 <0.4.0-0` for the DSH host. It retains the 0.2 line, including the Windows Desktop prereleases, and adds the 0.3 line starting at `0.3.0-alpha.1`. A supported range is not a claim that every build or desktop distribution was individually tested.

Host and peer declarations are both checked. DSH compares versions with `includePrerelease`; npm-style peer resolution does not include prereleases of a different patch unless that patch's prerelease line appears in the range. The DSH peer declarations therefore also admit the supported `0.2.2-*`, `0.2.3-*`, and `0.3.0-alpha.1` and later `0.3.0` prereleases explicitly. Cordis and Schemastery use their own versions.

The runtime matrix checks the lower bound (`0.2.1-alpha.1`, Linux), both Linux Web baselines (`0.2.2-rc.5` and `0.3.0-alpha.1`), and the Windows Desktop core (`0.2.3-alpha.2`). It runs the project's tests, installs the built tarball with DSH's own CLI, and boots an isolated Web profile to verify the client bundle and both plugin APIs. It does not touch a user's Desktop profile or require a model account.

The DSH 0.3 release removes the declarative agent-loop `agents` configuration, including empty arrays. The application-card runtime already creates Agents through `ctx.agents.create()`; the old test fixture no longer declares that key. No plugin data migration is required.
