import { Page, Locator } from '@playwright/test';
import { OcUtils } from './ocUtils';
import {SHORT_TIMEOUT} from "./constants";

export class WebTerminalPage {
  public terminalRows: Locator;
  private page: Page;

  // Locators
  private webTerminalButton: Locator;
  public webTerminalPage: Locator; // exposed for terminal output reading
  private startWTButton: Locator;

  constructor(page: Page) {
    this.page = page;
    console.debug('Initializing WebTerminalPage locators...');
    // OCP 4.x: data-quickstart-id attribute; OCP 5.0+: accessible name "Command line terminal"
    this.webTerminalButton = page.locator('[data-quickstart-id="qs-masthead-cloudshell"]')
      .or(page.getByRole('button', { name: 'Command line terminal' }));
    this.webTerminalPage = page.locator('.xterm-helper-textarea');
    // OCP 4.x: submit button inside "Initialize terminal" div; OCP 5.0+: may use different structure
    this.startWTButton = page.locator('div:has-text("Initialize terminal") button[data-test-id="submit-button"]')
      .or(page.locator('section:has-text("Initialize terminal") button[data-test-id="submit-button"]'));
    this.terminalRows = page.locator('.xterm-rows > div');
  }

  async clickOnWebTerminalIcon() {
    console.debug('Clicking on Web Terminal icon...');

    try {
      console.debug('Waiting for Web Terminal button to be visible...');
      await this.webTerminalButton.waitFor({ state: 'visible', timeout: 30000 });
      console.debug('Web Terminal button is visible, attempting click...');
      await this.webTerminalButton.click({ timeout: 10000 });
      console.debug('Successfully clicked Web Terminal button');
    } catch (error) {
      const count = await this.webTerminalButton.count();
      console.error(`Failed to click Web Terminal button. Elements found: ${count}`);

      if (count > 0) {
        const isVisible = await this.webTerminalButton.isVisible().catch(() => false);
        const isEnabled = await this.webTerminalButton.isEnabled().catch(() => false);
        const box = await this.webTerminalButton.boundingBox().catch(() => null);
        console.error(`Button state - Visible: ${isVisible}, Enabled: ${isEnabled}, BoundingBox: ${JSON.stringify(box)}`);
      }

      await this.page.screenshot({ path: 'playwright_logs/error-web-terminal-button.png', fullPage: true }).catch(() => {
        console.debug('Could not save screenshot');
      });

      throw error;
    }
  }

  async clickOnStartWebTerminalButton() {
    console.debug('Clicking Start Web Terminal button...');
    await this.startWTButton.click();
  }

  async openWebTerminal(timeout: number) {
    console.debug("Opening Web Terminal...");
    await this.clickOnWebTerminalIcon();

    const terminalTextArea = this.webTerminalPage; // Your xterm locator
    // Use the new, robust locator
    const initPanel = this.page.locator('section').filter({
      has: this.page.getByRole('heading', { name: 'Initialize terminal' })
    });

    // OCP 5.0+ error state: "Error loading OpenShift command line terminal" with "Try again"
    const errorHeading = this.page.getByRole('heading', { name: /error loading/i })
      .or(this.page.locator('div.co-cloudshell-exec__error-msg'));

    console.debug("Detecting whether terminal needs initialization...");

    const result = await Promise.race([
      // Check if the initialization panel is visible
      initPanel.waitFor({ state: 'visible', timeout }).then(() => 'init' as const).catch(() => null),
      // Check if the terminal itself is visible
      terminalTextArea.waitFor({ state: 'visible', timeout }).then(() => 'ready' as const).catch(() => null),
      // Check if error panel is visible (OCP 5.0+ or failed reconnect)
      errorHeading.waitFor({ state: 'visible', timeout }).then(() => 'error' as const).catch(() => null),
    ]);

    if (result === 'init') {
      console.debug("Terminal initialization detected -- waiting for it to finish...");
      await this.ensureTerminalInitialized(timeout);
      console.debug("Waiting for terminal to be visible...");
      await terminalTextArea.waitFor({ state: 'visible', timeout });
    } else if (result === 'error') {
      console.debug("Terminal error detected -- attempting retry...");
      await this.retryTerminalConnection(timeout);
      console.debug("Waiting for terminal to be visible after retry...");
      await terminalTextArea.waitFor({ state: 'visible', timeout });
    } else if (result === 'ready') {
      console.debug("Terminal already ready -- skipping initialization.");
    } else {
      await this.page.screenshot({ path: 'playwright_logs/error-terminal-open-timeout.png', fullPage: true }).catch(() => {});
      throw new Error('Terminal did not initialize, become ready, or show an error state within timeout');
    }

    console.debug("Terminal ready!");
  }

  async handleProjectCreationIfNeeded(namespace: string, timeout: number) {
    const debugPrefix = `[Debug] Project creation for "${namespace}"`;

    const projectDropdown = this.page.locator('button#form-ns-dropdown-namespace-field');
    const projectFilterInput = this.page.locator('input[placeholder="Select Project"]');

    const isDropdownVisible = await projectDropdown.isVisible({ timeout }).catch(() => false);
    if (!isDropdownVisible) {
      console.warn(`${debugPrefix}: ❌ Project dropdown not found within timeout.`);
      return false;
    }

    console.debug(`${debugPrefix}: Project dropdown detected — clicking to open...`);
    await projectDropdown.click();

    const isFilterVisible = await projectFilterInput.isVisible({ timeout }).catch(() => false);
    if (!isFilterVisible) {
      console.warn(`${debugPrefix}: ⚠️ Dropdown filter input not visible.`);
      return false;
    }

    console.debug(`${debugPrefix}: Typing "${namespace}" in dropdown filter`);
    await projectFilterInput.fill(namespace);
    await this.page.waitForTimeout(200); // Allow dropdown to update

    console.log(`${debugPrefix}: Waiting for project entry (handles 4.17, 4.20, and 5.0+)...`);

    // Race between 4.20/5.0 button and 4.17 li
    const entryNewPromise = this.page
        .locator(`button#${namespace}-link`)
        .waitFor({ state: 'visible', timeout })
        .then(() => 'new')
        .catch(() => false);

    const entryLegacyPromise = this.page
        .locator(`li[role="option"] >> text="${namespace}"`)
        .waitFor({ state: 'visible', timeout })
        .then(() => 'legacy')
        .catch(() => false);

    const entryResult = await Promise.race([entryNewPromise, entryLegacyPromise]);

    let projectEntry;
    if (entryResult === 'new') {
      console.log(`${debugPrefix}: Detected OpenShift 4.20+ / 5.0 style project entry`);
      projectEntry = this.page.locator(`button#${namespace}-link`);
    } else if (entryResult === 'legacy') {
      console.log(`${debugPrefix}: Detected OpenShift 4.17 style project entry`);
      projectEntry = this.page.locator(`li[role="option"] >> text="${namespace}"`);
    } else {
      console.warn(`${debugPrefix}: Project "${namespace}" not found in dropdown list.`);
      return false;
    }

    await projectEntry.scrollIntoViewIfNeeded();
    await projectEntry.click();

    console.debug(`${debugPrefix}: ✅ Project "${namespace}" selected successfully`);
    return true;
  }


  /**
   * Detects if the "Initialize terminal" page is shown.
   * If present, clicks the Start button to initialize the terminal.
   * If not present within timeout, assumes terminal is already initialized.
   */
  async ensureTerminalInitialized(timeout: number = 5000) {
    try {
      await this.handleProjectCreationIfNeeded(process.env.WEB_TERMINAL_NAMESPACE, SHORT_TIMEOUT);
      console.log('Waiting for start button to become visible');
      await this.startWTButton.waitFor({ state: 'visible', timeout });
      console.debug("⚠ 'Initialize terminal' view detected!");
      await this.clickOnStartWebTerminalButton();
      console.debug("✔ Clicked Start to initialize terminal.");
    } catch (error) {
      console.debug(`ℹ 'Initialize terminal' view not found within ${timeout}ms, proceeding directly.`);
    }
  }

  async retryTerminalConnection(timeout: number) {
    // OCP 5.0+: "Try again"; OCP 4.x: "Restart terminal"
    const retryBtn = this.page.getByRole('button', { name: 'Try again' })
      .or(this.page.locator('button:has-text("Restart terminal")'));

    try {
      await retryBtn.waitFor({ state: 'visible', timeout: 10000 });
      console.debug("Clicking retry/restart button...");
      await retryBtn.click({ force: true });
    } catch {
      console.debug("Retry button not found, terminal may recover on its own.");
    }
  }

  async typeAndEnterIntoWebTerminal(text: string) {
    console.debug(`Typing and sending Enter (stdout + stderr to file): ${text}`);
    // Redirect both stdout and stderr to /tmp/test-stdout.txt
    await this.webTerminalPage.focus();
    await this.page.keyboard.type(`${text} >> /tmp/test-stdout.txt 2>&1`,  { delay: 0 });
    await this.page.keyboard.press('Enter');
    await this.page.waitForTimeout(500);
  }

  async provideInputIntoWebTerminal(text: string) {
    await this.webTerminalPage.focus();
    await this.page.keyboard.type(`${text}`,  { delay: 0 });
    await this.page.keyboard.press('Enter');
  }

  async waitForOutputContains(expected: string, timeout = 10000) {
    const start = Date.now();
    let output = '';
    while (Date.now() - start < timeout) {
      output = await OcUtils.getTerminalOutput();
      if (output.includes(expected)) return;
      await this.page.waitForTimeout(500);
    }
    console.debug('Terminal output:\n', output);
    throw new Error(`Expected output not found: "${expected}"`);
  }

  async waitForTerminalClosed(timeout: number = 30000) {
    // OCP 4.x: class-based error message; OCP 5.0+: heading-based error
    const closedMsg = this.page.locator(
        'div.co-cloudshell-exec__error-msg:has-text("The terminal connection has closed")'
    ).or(
        this.page.getByRole('heading', { name: /error loading/i })
    ).or(
        this.page.locator('text=Failed to connect to your OpenShift command line terminal')
    );
    console.debug("Waiting for terminal to close...");
    try {
      await closedMsg.waitFor({ state: 'visible', timeout }); // actively waits up to `timeout`
      console.debug("⚠ Terminal connection closed detected!");
      return true;
    } catch {
      console.debug("ℹ Terminal did not close within timeout");
      return false;
    }
  }

  async waitUntilTerminalIsRestarted(timeout: number = 30000) {
    // OCP 4.x: "Restart terminal"; OCP 5.0+: "Try again"
    const restartBtn = this.page.locator('button:has-text("Restart terminal")')
      .or(this.page.getByRole('button', { name: 'Try again' }));

    console.debug('⚠ Terminal connection closed! Restarting...');
    await restartBtn.click({ force: true });

    // Wait for terminal to appear, with timeout
    const startTime = Date.now();
    while (true) {
      const elapsed = Date.now() - startTime;
      if (elapsed > timeout) {
        throw new Error(`❌ Terminal did not restart within ${timeout / 1000}s`);
      }

      try {
        // Replace with your existing wait for xterm logic
        if (await this.webTerminalPage.isVisible({ timeout: 1000 })) {
          console.debug('✔ Terminal restarted and ready!');
          break;
        }
      } catch {
        // ignore, retry
      }

      await this.page.waitForTimeout(500); // small wait before retry
    }
  }

  async close() {
    await this.page.close();
  }
}
