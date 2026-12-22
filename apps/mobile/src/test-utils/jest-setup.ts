// Jest setup for every test file (package.json "setupFilesAfterEnv").
import { configure } from '@testing-library/react-native';

// `findBy*` and `waitFor` give up after 1 s by default. A screen's first render in a file
// (module loading, a chain of fake API calls) can take longer when the whole monorepo's tests
// run in parallel and share the CPU, so wait up to 5 s. Passing tests are not slowed down.
configure({ asyncUtilTimeout: 5000 });
