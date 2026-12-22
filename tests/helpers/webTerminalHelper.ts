import { Page, Locator } from '@playwright/test';
import { OcUtils } from './ocUtils';
import { SHORT_TIMEOUT } from "./constants";
import { OcpLocators, getOcpLocators } from './ocpLocators';

export class WebTerminalPage {
  public terminalRows: Locator;
  private page: Page;
  private locators: OcpLocators;

  public webTerminalPage: Locator; // exposed for terminal output reading

  constructor(page: Page) {
    this.page = page;
    console.debug('Initializing WebTerminalPage locators...');
    this.locators = getOcpLocators(page);
    this.webTerminalPage = page.locator('.xterm-helper-textarea');
    this.terminalRows = page.locator('.xterm-rows > div');
  }

  async clickOnWebTerminalIcon() {
    console.debug('Clicking on Web Terminal icon...');

    try {
      console.debug('Waiting for Web Terminal button to be visible...');
      await this.locators.webTerminalButton.waitFor({ state: 'visible', timeout: 30000 });
      console.debug('Web Terminal button is visible, attempting click...');
      await this.locators.webTerminalButton.click({ timeout: 10000 });
      console.debug('Successfully clicked Web Terminal button');
    } catch (error) {
      const count = await this.locators.webTerminalButton.count();
      console.error(`Failed to click Web Terminal button. Elements found: ${count}`);

      if (count > 0) {
        const isVisible = await this.locators.webTerminalButton.isVisible().catch(() => false);
        const isEnabled = await this.locators.webTerminalButton.isEnabled().catch(() => false);
        const box = await this.locators.webTerminalButton.boundingBox().catch(() => null);
        console.error(`Button state - Visible: ${isVisible}, Enabled: ${isEnabled}, BoundingBox: ${JSON.stringify(box)}`);
      }

      await this.page.screenshot({ path: 'playwright_logs/error-web-terminal-button.png', fullPage: true }).catch(() => {
        console.debug('Could not save screenshot');
      });

      throw error;
    }
  }

  async openWebTerminal(timeout: number, maxRetries: number = 2) {
    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      console.debug(`Opening Web Terminal (attempt ${attempt}/${maxRetries})...`);
      await this.clickOnWebTerminalIcon();

      const terminalTextArea = this.webTerminalPage;
      const initPanel = this.page.locator('section').filter({
        has: this.page.getByRole('heading', { name: 'Initialize terminal' })
      });

      console.debug("Detecting whether terminal needs initialization...");

      const result = await Promise.race([
        initPanel.waitFor({ state: 'visible', timeout }).then(() => 'init' as const).catch(() => null),
        terminalTextArea.waitFor({ state: 'visible', timeout }).then(() => 'ready' as const).catch(() => null),
        this.locators.errorIndicator.waitFor({ state: 'visible', timeout }).then(() => 'error' as const).catch(() => null),
      ]);

      if (result === 'init') {
        console.debug("Terminal initialization detected -- waiting for it to finish...");
        await this.ensureTerminalInitialized(timeout);
        console.debug("Waiting for terminal to be visible...");
        await terminalTextArea.waitFor({ state: 'visible', timeout });
        console.debug("Terminal ready!");
        return;
      } else if (result === 'error') {
        console.debug("Terminal error detected -- attempting retry...");
        await this.retryTerminalConnection();
        // "Try again" on OCP 5.0 can reload the page, so re-open the terminal
        console.debug("Waiting for page to stabilize after retry...");
        await this.page.waitForLoadState('domcontentloaded');
        if (attempt < maxRetries) {
          continue;
        }
        throw new Error('Terminal showed error state after all retry attempts');
      } else if (result === 'ready') {
        console.debug("Terminal already ready -- skipping initialization.");
        return;
      } else {
        await this.page.screenshot({ path: 'playwright_logs/error-terminal-open-timeout.png', fullPage: true }).catch(() => {});
        throw new Error('Terminal did not initialize, become ready, or show an error state within timeout');
      }
    }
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

    const projectEntry = this.locators.projectEntry(namespace);
    try {
      await projectEntry.waitFor({ state: 'visible', timeout });
    } catch {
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
      await this.locators.startWTButton.waitFor({ state: 'visible', timeout });
      console.debug("⚠ 'Initialize terminal' view detected!");
      await this.locators.startWTButton.click();
      console.debug("✔ Clicked Start to initialize terminal.");
    } catch (error) {
      console.debug(`ℹ 'Initialize terminal' view not found within ${timeout}ms, proceeding directly.`);
    }
  }

  async retryTerminalConnection() {
    try {
      await this.locators.restartButton.waitFor({ state: 'visible', timeout: 10000 });
      console.debug("Clicking retry/restart button...");
      await this.locators.restartButton.click({ force: true });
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
    console.debug("Waiting for terminal to close...");
    try {
      await this.locators.terminalClosedMsg.waitFor({ state: 'visible', timeout });
      console.debug("⚠ Terminal connection closed detected!");
      return true;
    } catch {
      console.debug("ℹ Terminal did not close within timeout");
      return false;
    }
  }

  async waitUntilTerminalIsRestarted(timeout: number = 30000) {
    console.debug('⚠ Terminal connection closed! Restarting...');
    await this.locators.restartButton.click({ force: true });

    // Wait for terminal to appear, with timeout
    const startTime = Date.now();
    while (true) {
      const elapsed = Date.now() - startTime;
      if (elapsed > timeout) {
        throw new Error(`❌ Terminal did not restart within ${timeout / 1000}s`);
      }

      try {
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
