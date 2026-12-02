import test from 'node:test';
import assert from 'node:assert';
import {
  resolveVoiceButtonState,
  canAccessAiAdminSettings,
  getVoiceErrorMessage,
} from '../../components/copilot/voice/voiceStateMachine.ts';
import {
  getVoiceConfig,
  getAiAdminSettings,
  updateAiAdminSettings,
} from '../../components/copilot/voice/voiceApi.ts';
import {
  mapScanErrorCode,
  resolveDocumentScanState,
  evaluateSelectedScanFile,
  isXmlDocumentFile,
  hasUserGivenOcrConsent,
  saveUserOcrConsent,
  OCR_CONSENT_KEY,
} from '../../components/documents/documentScanTransformers.ts';
import { getErrorMessageByCode } from '../../components/copilot/copilotApi.ts';

test('AI Consent & Feature Flag Helpers (Task AI-CONSENT-FE1)', async (t) => {
  await t.test('1. resolveVoiceButtonState: Help Center (browser mode)', () => {
    // 1.1 Đang tải -> ẩn
    const loadingState = resolveVoiceButtonState({
      config: null,
      loading: true,
      mode: 'browser',
      isBrowserSpeechSupported: true,
      isMediaRecorderSupported: false,
    });
    assert.strictEqual(loadingState.visible, false);
    assert.strictEqual(loadingState.reason, 'loading');

    // 1.2 Core không có gói AI (available: false / 404) -> ẩn
    const unavailableState = resolveVoiceButtonState({
      config: { enabled: false, provider: 'gemini', available: false },
      loading: false,
      mode: 'browser',
      isBrowserSpeechSupported: true,
      isMediaRecorderSupported: false,
    });
    assert.strictEqual(unavailableState.visible, false);
    assert.strictEqual(unavailableState.reason, 'unavailable');

    // 1.3 Tenant tắt voice -> hiện nút disabled kèm tooltip
    const disabledState = resolveVoiceButtonState({
      config: { enabled: false, provider: 'browser', available: true },
      loading: false,
      mode: 'browser',
      isBrowserSpeechSupported: true,
      isMediaRecorderSupported: false,
    });
    assert.strictEqual(disabledState.visible, true);
    assert.strictEqual(disabledState.disabled, true);
    assert.strictEqual(disabledState.reason, 'disabled_by_admin');
    assert.ok(disabledState.tooltip.includes('Quản trị viên chưa bật'));

    // 1.4 Tenant bật voice với provider=browser -> dùng consent_notice từ backend
    const browserEnabled = resolveVoiceButtonState({
      config: {
        enabled: true,
        provider: 'browser',
        consent_notice: 'Thông báo đồng ý trình duyệt từ backend',
        available: true,
      },
      loading: false,
      mode: 'browser',
      isBrowserSpeechSupported: true,
      isMediaRecorderSupported: false,
    });
    assert.strictEqual(browserEnabled.visible, true);
    assert.strictEqual(browserEnabled.disabled, false);
    assert.strictEqual(browserEnabled.effectiveProvider, 'browser');
    assert.strictEqual(browserEnabled.consentNotice, 'Thông báo đồng ý trình duyệt từ backend');

    // 1.5 Tenant bật voice với provider=gemini nhưng Help dùng browser -> không lấy nhầm notice của Gemini
    const geminiConfigHelp = resolveVoiceButtonState({
      config: {
        enabled: true,
        provider: 'gemini',
        consent_notice: 'Thông báo của Gemini',
        available: true,
      },
      loading: false,
      mode: 'browser',
      isBrowserSpeechSupported: true,
      isMediaRecorderSupported: false,
    });
    assert.strictEqual(geminiConfigHelp.visible, true);
    assert.strictEqual(geminiConfigHelp.effectiveProvider, 'browser');
    assert.strictEqual(geminiConfigHelp.consentNotice, undefined);
  });

  await t.test('2. resolveVoiceButtonState: Copilot mode & fallback provider', () => {
    // 2.1 Tắt voice -> ẩn nút micro ở Copilot
    const disabledCopilot = resolveVoiceButtonState({
      config: { enabled: false, provider: 'gemini', available: true },
      mode: 'copilot',
      isBrowserSpeechSupported: true,
      isMediaRecorderSupported: true,
    });
    assert.strictEqual(disabledCopilot.visible, false);

    // 2.2 Provider=browser nhưng trình duyệt không hỗ trợ -> fallback Gemini, không dùng nhầm notice browser
    const fallbackCopilot = resolveVoiceButtonState({
      config: {
        enabled: true,
        provider: 'browser',
        consent_notice: 'Notice dành cho trình duyệt',
        available: true,
      },
      mode: 'copilot',
      isBrowserSpeechSupported: false,
      isMediaRecorderSupported: true,
    });
    assert.strictEqual(fallbackCopilot.visible, true);
    assert.strictEqual(fallbackCopilot.effectiveProvider, 'gemini');
    assert.strictEqual(fallbackCopilot.consentNotice, undefined);

    // 2.3 Provider=gemini khớp effectiveProvider -> giữ consent_notice từ backend
    const geminiCopilot = resolveVoiceButtonState({
      config: {
        enabled: true,
        provider: 'gemini',
        consent_notice: 'Âm thanh gửi tới Google Gemini',
        available: true,
      },
      mode: 'copilot',
      isBrowserSpeechSupported: false,
      isMediaRecorderSupported: true,
    });
    assert.strictEqual(geminiCopilot.visible, true);
    assert.strictEqual(geminiCopilot.effectiveProvider, 'gemini');
    assert.strictEqual(geminiCopilot.consentNotice, 'Âm thanh gửi tới Google Gemini');
  });

  await t.test('3. resolveDocumentScanState: trạng thái nút scan theo OCR config & 404', () => {
    // 3.1 Core demo (404 / available: false) -> ẩn tính năng
    const coreDemo = resolveDocumentScanState({
      enabled: false,
      xml_local_enabled: false,
      available: false,
    });
    assert.strictEqual(coreDemo.visible, false);
    assert.strictEqual(coreDemo.disabled, true);

    // 3.2 OCR tắt, XML cục bộ bật -> vẫn cho chọn .xml kèm tooltip giải thích
    const ocrOffXmlOn = resolveDocumentScanState({
      enabled: false,
      xml_local_enabled: true,
      available: true,
    }, { isMobile: true });
    assert.strictEqual(ocrOffXmlOn.visible, true);
    assert.strictEqual(ocrOffXmlOn.disabled, false);
    assert.strictEqual(ocrOffXmlOn.ocrEnabled, false);
    assert.strictEqual(ocrOffXmlOn.accept, '.xml,text/xml,application/xml');
    assert.strictEqual(ocrOffXmlOn.capture, undefined);
    assert.ok(ocrOffXmlOn.tooltip.includes('XML'));

    // 3.3 Cả OCR và XML tắt -> nút disabled kèm tooltip
    const allOff = resolveDocumentScanState({
      enabled: false,
      xml_local_enabled: false,
      available: true,
    });
    assert.strictEqual(allOff.visible, true);
    assert.strictEqual(allOff.disabled, true);

    // 3.4 OCR bật -> chấp nhận ảnh/PDF/XML và giữ consent_notice
    const ocrOn = resolveDocumentScanState({
      enabled: true,
      xml_local_enabled: true,
      consent_notice: 'Ảnh/PDF gửi tới Google Gemini',
      available: true,
    }, { isMobile: true });
    assert.strictEqual(ocrOn.visible, true);
    assert.strictEqual(ocrOn.disabled, false);
    assert.strictEqual(ocrOn.ocrEnabled, true);
    assert.strictEqual(ocrOn.capture, 'environment');
    assert.ok(ocrOn.accept.includes('application/pdf'));
    assert.strictEqual(ocrOn.consentNotice, 'Ảnh/PDF gửi tới Google Gemini');
  });

  await t.test('4. evaluateSelectedScanFile & OCR consent storage', () => {
    const fakeStore: Record<string, string> = {};
    (globalThis as any).localStorage = {
      getItem: (k: string) => fakeStore[k] || null,
      setItem: (k: string, v: string) => {
        fakeStore[k] = v;
      },
      removeItem: (k: string) => {
        delete fakeStore[k];
      },
    };

    assert.strictEqual(isXmlDocumentFile({ name: 'hoadon.XML', type: '' }), true);
    assert.strictEqual(isXmlDocumentFile({ name: 'doc.dat', type: 'application/xml' }), true);
    assert.strictEqual(isXmlDocumentFile({ name: 'invoice.pdf', type: 'application/pdf' }), false);

    // 4.1 OCR tắt: chặn ảnh/PDF, vẫn cho XML upload trực tiếp
    const cfgOff = { enabled: false, xml_local_enabled: true, available: true };
    const imgWhenOff = evaluateSelectedScanFile({ name: 'bill.jpg', type: 'image/jpeg' }, cfgOff, false);
    assert.strictEqual(imgWhenOff.action, 'block');
    assert.ok(imgWhenOff.message?.includes('OCR'));

    const xmlWhenOff = evaluateSelectedScanFile({ name: 'einv.xml', type: 'text/xml' }, cfgOff, false);
    assert.strictEqual(xmlWhenOff.action, 'upload');

    // 4.2 OCR bật: XML không hỏi consent; ảnh/PDF lần đầu hỏi consent, lần sau upload luôn
    const cfgOn = {
      enabled: true,
      xml_local_enabled: true,
      consent_notice: 'Thông báo OCR bên thứ ba',
      available: true,
    };
    const xmlWhenOn = evaluateSelectedScanFile({ name: 'einv.xml', type: 'text/xml' }, cfgOn, false);
    assert.strictEqual(xmlWhenOn.action, 'upload');

    assert.strictEqual(hasUserGivenOcrConsent(), false);
    const pdfFirstTime = evaluateSelectedScanFile(
      { name: 'invoice.pdf', type: 'application/pdf' },
      cfgOn,
      hasUserGivenOcrConsent(),
    );
    assert.strictEqual(pdfFirstTime.action, 'require_consent');
    assert.strictEqual(pdfFirstTime.consentNotice, 'Thông báo OCR bên thứ ba');

    saveUserOcrConsent();
    assert.strictEqual(fakeStore[OCR_CONSENT_KEY], 'true');
    assert.strictEqual(hasUserGivenOcrConsent(), true);

    const pdfAfterConsent = evaluateSelectedScanFile(
      { name: 'invoice.pdf', type: 'application/pdf' },
      cfgOn,
      hasUserGivenOcrConsent(),
    );
    assert.strictEqual(pdfAfterConsent.action, 'upload');
  });

  await t.test('5. Ánh xạ mã lỗi 403 OCR_DISABLED & VOICE_DISABLED sang tiếng Việt', () => {
    const ocrErr = mapScanErrorCode('OCR_DISABLED');
    assert.ok(ocrErr.includes('OCR'));
    assert.ok(ocrErr.includes('XML'));

    const voiceErr = getVoiceErrorMessage('VOICE_DISABLED');
    assert.strictEqual(voiceErr, 'Tính năng nhập giọng nói đã bị tắt bởi quản trị viên');

    assert.ok(getErrorMessageByCode('OCR_DISABLED').includes('OCR'));
    assert.ok(getErrorMessageByCode('VOICE_DISABLED').includes('giọng nói'));
  });

  await t.test('6. canAccessAiAdminSettings: kiểm tra SYSTEM:update & gói AI', () => {
    assert.strictEqual(
      canAccessAiAdminSettings({ canUpdateSystem: false, isAiPackageEnabled: true, available: true }),
      false,
    );
    assert.strictEqual(
      canAccessAiAdminSettings({ canUpdateSystem: true, isAiPackageEnabled: false, available: true }),
      false,
    );
    assert.strictEqual(
      canAccessAiAdminSettings({ canUpdateSystem: true, isAiPackageEnabled: true, available: false }),
      false,
    );
    assert.strictEqual(
      canAccessAiAdminSettings({ canUpdateSystem: true, isAiPackageEnabled: true, available: true }),
      true,
    );
  });

  await t.test('7. API clients: xử lý 404 core demo (không ném lỗi) và GET/PUT /ai/settings', async () => {
    const originalFetch = globalThis.fetch;
    try {
      // 7.1 404 trên core demo -> available: false, enabled: false
      globalThis.fetch = (async () =>
        new Response(JSON.stringify({ message: 'Not Found' }), {
          status: 404,
          headers: { 'Content-Type': 'application/json' },
        })) as any;

      const voice404 = await getVoiceConfig('http://localhost:3000/api');
      assert.strictEqual(voice404.available, false);
      assert.strictEqual(voice404.enabled, false);

      const settings404 = await getAiAdminSettings('http://localhost:3000/api');
      assert.strictEqual(settings404.available, false);
      assert.strictEqual(settings404.ocrEnabled, false);
      assert.strictEqual(settings404.voiceEnabled, false);

      // 7.2 200 GET & PUT /ai/settings
      let lastRequest: { url: string; method?: string; body?: string } | null = null;
      globalThis.fetch = (async (url: string, init?: RequestInit) => {
        lastRequest = { url, method: init?.method, body: init?.body as string | undefined };
        if (init?.method === 'PUT') {
          return new Response(
            JSON.stringify({
              ocrEnabled: true,
              voiceEnabled: true,
              voiceProvider: 'browser',
              ocrConsentNotice: 'OCR notice',
              voiceConsentNotice: 'Voice notice',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(
          JSON.stringify({
            ocrEnabled: false,
            voiceEnabled: false,
            voiceProvider: 'gemini',
            ocrConsentNotice: 'OCR notice',
            voiceConsentNotice: 'Voice notice',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }) as any;

      const initial = await getAiAdminSettings('http://localhost:3000/api');
      assert.strictEqual(initial.available, true);
      assert.strictEqual(initial.ocrEnabled, false);
      assert.strictEqual(initial.voiceEnabled, false);
      assert.strictEqual(initial.voiceProvider, 'gemini');
      assert.strictEqual(initial.ocrConsentNotice, 'OCR notice');

      const updated = await updateAiAdminSettings(
        { ocrEnabled: true, voiceEnabled: true, voiceProvider: 'browser' },
        'http://localhost:3000/api',
      );
      assert.strictEqual((lastRequest as any)?.url, 'http://localhost:3000/api/ai/settings');
      assert.strictEqual((lastRequest as any)?.method, 'PUT');
      assert.strictEqual(updated.ocrEnabled, true);
      assert.strictEqual(updated.voiceEnabled, true);
      assert.strictEqual(updated.voiceProvider, 'browser');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
