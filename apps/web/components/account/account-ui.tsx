'use client';
import Image from 'next/image';
import { theme } from 'antd';
import errorIcon from './assets/error.svg';
import styles from './account.module.css';

export function ErrorNotice({ message }: { message?: string | null }) {
  const { token } = theme.useToken();
  return message ? (
    <p role="alert" className={styles.error} style={{ color: token.colorError }}>
      <Image src={errorIcon} alt="" width={20} height={20} unoptimized />
      {message}
    </p>
  ) : null;
}
