import styles from './page.module.css';

export default function AdminHomePage() {
  return (
    <main className={styles.main}>
      <h1 className={styles.title}>Bholtav Admin</h1>
      <p className={styles.subtitle}>Moderation, users, listings and settings will live here.</p>
    </main>
  );
}
