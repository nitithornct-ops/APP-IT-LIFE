import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LineRegistrationPage } from './LineRegistrationPage';

const { lineApiFetchMock, getTokenMock, setSessionMock } = vi.hoisted(() => ({
  lineApiFetchMock: vi.fn(), getTokenMock: vi.fn(), setSessionMock: vi.fn(),
}));
vi.mock('../services/lineApiClient', () => ({ lineApiFetch: lineApiFetchMock, getLineSessionToken: getTokenMock }));
vi.mock('../lib/supabase', () => ({ supabase: { auth: { setSession: setSessionMock } } }));

beforeEach(() => {
  getTokenMock.mockReturnValue('line-token');
  setSessionMock.mockResolvedValue({ error: null });
  lineApiFetchMock.mockImplementation((path: string) => path.endsWith('/register')
    ? Promise.resolve({ username: 'somchai.j2' })
    : Promise.resolve({ status: 'ready', session: { access_token: 'access', refresh_token: 'refresh' } }));
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

function renderPage() {
  return render(<MemoryRouter initialEntries={['/line/register']}><Routes>
    <Route path="/line/register" element={<LineRegistrationPage />} />
    <Route path="/login" element={<p>login page</p>} />
    <Route path="/" element={<p>system home</p>} />
  </Routes></MemoryRouter>);
}

function fillRegistration(password = 'Password123') {
  fireEvent.change(screen.getByLabelText('ชื่อ–นามสกุล'), { target: { value: 'สมชาย ใจดี' } });
  fireEvent.change(screen.getByLabelText('ชื่อภาษาอังกฤษ'), { target: { value: 'Somchai' } });
  fireEvent.change(screen.getByLabelText('นามสกุลภาษาอังกฤษ'), { target: { value: 'Jaidee' } });
  fireEvent.change(screen.getByLabelText('รหัสพนักงาน (ถ้ามี)'), { target: { value: 'EMP-01' } });
  fireEvent.change(screen.getByLabelText('กำหนดรหัสผ่าน'), { target: { value: password } });
  fireEvent.change(screen.getByLabelText('ยืนยันรหัสผ่าน'), { target: { value: password } });
  fireEvent.click(screen.getByRole('checkbox'));
}

describe('LINE first-time registration', () => {
  it('creates and displays the allocated username, then signs in', async () => {
    renderPage();
    fillRegistration();
    expect(screen.getByText('somchai.j')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'สร้างบัญชี' }));

    expect(await screen.findByTestId('line-created-username')).toHaveTextContent('somchai.j2');
    await waitFor(() => expect(setSessionMock).toHaveBeenCalledWith({ access_token: 'access', refresh_token: 'refresh' }));
    const [, options] = lineApiFetchMock.mock.calls.find(([path]) => path.endsWith('/register'))!;
    expect(JSON.parse(options.body)).toMatchObject({ firstNameEn: 'Somchai', lastNameEn: 'Jaidee', employeeCode: 'EMP-01', consent: true });
    fireEvent.click(screen.getByRole('button', { name: 'เข้าสู่ระบบ' }));
    expect(await screen.findByText('system home')).toBeVisible();
  });

  it('rejects weak passwords before submitting any data', async () => {
    renderPage();
    fillRegistration('weak');
    fireEvent.click(screen.getByRole('button', { name: 'สร้างบัญชี' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('รหัสผ่านต้องมีอย่างน้อย 8 ตัว');
    expect(lineApiFetchMock).not.toHaveBeenCalled();
  });

  it('returns to login when no LINE session is present', async () => {
    getTokenMock.mockReturnValue(null);
    renderPage();
    expect(await screen.findByText('login page')).toBeVisible();
  });
});
