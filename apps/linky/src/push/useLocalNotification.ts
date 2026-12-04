const noNotification = async (): Promise<void> => {};

/** Phones show no local notifications yet. */
export const useLocalNotification = () => noNotification;
