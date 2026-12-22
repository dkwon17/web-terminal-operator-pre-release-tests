import { test as base, chromium } from '@playwright/test';
import { WebTerminalPage } from './helpers/webTerminalHelper';
import {doOpenShiftLoginAsPerMode} from './helpers/loginHelper';
import {LONG_TIMEOUT, TEST_SETUP_TIMEOUT} from "./helpers/constants";
import {OcUtils} from "./helpers/ocUtils";

const test = base.extend<{ page: any }>({
    page: async ({}, use) => {
        const browser = await chromium.launch({ 
            headless: process.env.PLAYWRIGHT_HEADLESS !== 'false' 
        });
        const context = await browser.newContext();
        const page = await context.newPage();
        await use(page);
    },
});

test.describe.configure({ mode: 'serial' }); // sequential
test.setTimeout(TEST_SETUP_TIMEOUT);

const isArm64 = ['arm64', 'aarch64'].includes(process.env.CLUSTER_ARCH ?? '');

test.describe('WTOCTL : Change ', () => {
    let terminal: WebTerminalPage;

    test.beforeAll(async ({ page }) => {
        test.setTimeout(TEST_SETUP_TIMEOUT);
        await OcUtils.verifyCliUser();
        await doOpenShiftLoginAsPerMode(page, process.env.TEST_MODE || 'admin');
        terminal = new WebTerminalPage(page);
        await terminal.openWebTerminal(LONG_TIMEOUT);
    });

    test('Set tooling image', async () => {
        test.skip(isArm64, 'Skipping: test image quay.io/aobuchow/wto-tooling:prerelease-test-image is amd64-only');

        console.log('[STEP 1/5] Typing and entering command to set tooling image...');
        await terminal.typeAndEnterIntoWebTerminal('wtoctl set image quay.io/aobuchow/wto-tooling:prerelease-test-image');

        console.log('[STEP 3/5] Waiting for terminal to close...');
        const closed = await terminal.waitForTerminalClosed(LONG_TIMEOUT);

        if (closed) {
            console.log('[OK] Terminal closed successfully.');
            console.log('[INFO] Waiting for terminal to restart...');
            await terminal.waitUntilTerminalIsRestarted(LONG_TIMEOUT);
            console.log('[OK] Terminal restart initiated.');
        } else {
            console.log('[WARN] Terminal did not close within the specified timeout.');
        }

        console.log('[STEP 4/5] Verifying the shell environment after restart by running "echo $SHELL"...');
        await terminal.typeAndEnterIntoWebTerminal('echo $SHELL');

        await terminal.waitForOutputContains('fish', LONG_TIMEOUT);
        console.log('[OK] Shell environment successfully verified as "fish".');

        // 4. Final Cleanup
        console.log('[STEP 5/5] Executing final cleanup command: "oc delete dw --all"...');
        await terminal.typeAndEnterIntoWebTerminal('oc delete dw --all');
        console.log('[OK] Cleanup command executed.');
    });


    test.afterAll(async () => {
        await terminal.close();
    });
});
