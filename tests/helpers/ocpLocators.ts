import { Page, Locator } from '@playwright/test';

export interface OcpLocators {
  webTerminalButton: Locator;
  startWTButton: Locator;
  errorIndicator: Locator;
  terminalClosedMsg: Locator;
  restartButton: Locator;
  projectEntry(namespace: string): Locator;
}

function ocpPre5Locators(page: Page): OcpLocators {
  return {
    webTerminalButton: page.locator('[data-quickstart-id="qs-masthead-cloudshell"]'),
    startWTButton: page.locator('div:has-text("Initialize terminal") button[data-test-id="submit-button"]'),
    errorIndicator: page.locator('div.co-cloudshell-exec__error-msg'),
    terminalClosedMsg: page.locator('div.co-cloudshell-exec__error-msg:has-text("The terminal connection has closed")'),
    restartButton: page.locator('button:has-text("Restart terminal")'),
    projectEntry: (namespace: string) => page.locator(`li[role="option"] >> text="${namespace}"`),
  };
}

function ocp5Locators(page: Page): OcpLocators {
  return {
    webTerminalButton: page.getByRole('button', { name: 'Command line terminal' }),
    startWTButton: page.locator('section:has-text("Initialize terminal") button[data-test-id="submit-button"]'),
    errorIndicator: page.getByRole('heading', { name: /error loading/i }),
    terminalClosedMsg: page.locator('text=Failed to connect to your OpenShift command line terminal')
      .or(page.getByRole('heading', { name: /error loading/i })),
    restartButton: page.getByRole('button', { name: 'Try again' }),
    projectEntry: (namespace: string) => page.locator(`button#${namespace}-link`),
  };
}

export function getOcpLocators(page: Page): OcpLocators {
  const version = process.env.OCP_VERSION ?? '';
  const major = parseInt(version.split('.')[0], 10);
  if (major >= 5) {
    console.debug(`Using OCP 5.0+ locators (OCP_VERSION=${version})`);
    return ocp5Locators(page);
  }
  console.debug(`Using OCP pre-5.0 locators (OCP_VERSION=${version || 'unset'})`);
  return ocpPre5Locators(page);
}
