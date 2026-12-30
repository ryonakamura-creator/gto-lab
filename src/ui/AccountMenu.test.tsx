// @vitest-environment jsdom
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { getToken, setToken } from '../api/client';
import { AccountMenu } from './AccountMenu';
import { USER, fakeServer, noServer, reset, show } from './testing';

afterEach(reset);

const fillLogin = async (password: string) => {
  await userEvent.click(await screen.findByRole('button', { name: 'ログイン / 登録' }));
  await userEvent.type(screen.getByLabelText('メールアドレス'), 'test@example.com');
  await userEvent.type(screen.getByLabelText(/^パスワード/), password);
  await userEvent.click(screen.getByRole('button', { name: 'ログイン' }));
};

describe('ログイン', () => {
  it('ログインすると、名前が出てトークンを覚える', async () => {
    const calls = fakeServer({ 'POST /login': { body: { token: 'tok', user: USER } } });
    show(<AccountMenu />);
    await fillLogin('password1');
    expect(await screen.findByRole('button', { name: /テスト/ })).toBeTruthy();
    expect(screen.queryByLabelText('メールアドレス')).toBeNull();
    expect(getToken()).toBe('tok');
    expect(calls.find((c) => c.route === 'POST /login')?.body).toEqual({ email: 'test@example.com', password: 'password1' });
  });

  it('パスワードが違うと、理由を出して、入力した内容を残す', async () => {
    fakeServer({ 'POST /login': { status: 401, body: { error: 'メールアドレスかパスワードが違います' } } });
    show(<AccountMenu />);
    await fillLogin('wrong-password');
    expect(await screen.findByText('メールアドレスかパスワードが違います')).toBeTruthy();
    expect(screen.getByLabelText<HTMLInputElement>('メールアドレス').value).toBe('test@example.com');
    expect(getToken()).toBeNull();
  });

  it('期限が切れていたら、ログアウトして知らせる', async () => {
    setToken('old');
    fakeServer({ 'GET /me': { status: 401, body: { error: 'ログインしてください' } } });
    show(<AccountMenu />);
    expect((await screen.findByRole('alert')).textContent).toContain('ログインの期限が切れました');
    expect(getToken()).toBeNull();
  });

  it('サーバーがなければ、ログインを出さずにメニューだけ出す', async () => {
    noServer();
    show(<AccountMenu />);
    await userEvent.click(screen.getByRole('button', { name: /メニュー/ }));
    expect(screen.getByRole('link', { name: '個人情報の扱い' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'ログイン / 登録' })).toBeNull();
  });
});

describe('ログイン中のメニュー', () => {
  const open = async (owner: boolean, routes = {}) => {
    setToken('tok');
    const calls = fakeServer({ 'GET /me': { body: { user: { ...USER, owner } } }, ...routes });
    show(<AccountMenu />);
    await userEvent.click(await screen.findByRole('button', { name: /テスト/ }));
    return calls;
  };

  it('「利用者数」は運営者にだけ出す', async () => {
    await open(false);
    expect(screen.getByRole('button', { name: 'ログアウト' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: '利用者数' })).toBeNull();
    reset();
    await open(true);
    expect(screen.getByRole('link', { name: '利用者数' })).toBeTruthy();
  });

  it('退会は、確認でパスワードを入れるまで送らない', async () => {
    const calls = await open(false, { 'POST /me/deletion': { body: null } });
    await userEvent.click(screen.getByRole('button', { name: '退会' }));
    await userEvent.click(screen.getByRole('button', { name: 'すべて消して退会する' }));
    expect(calls.some((c) => c.route === 'POST /me/deletion')).toBe(false);
    await userEvent.type(screen.getByLabelText(/パスワードを入力/), 'password1');
    await userEvent.click(screen.getByRole('button', { name: 'すべて消して退会する' }));
    expect((await screen.findByRole('status')).textContent).toContain('退会しました');
    expect(getToken()).toBeNull();
  });
});
