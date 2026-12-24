CREATE DATABASE IF NOT EXISTS equipment_tracker;
USE equipment_tracker;

CREATE TABLE IF NOT EXISTS users (
    id INT AUTO_INCREMENT PRIMARY KEY,
    username VARCHAR(100) NOT NULL UNIQUE,
    email VARCHAR(255) NOT NULL UNIQUE,
    password_hash VARCHAR(255) NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS equipment (
    id INT AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(100) NOT NULL,
    type VARCHAR(50) NOT NULL,
    status ENUM('Available', 'In Use', 'Maintenance') DEFAULT 'Available',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

-- Sample ROV items for testing (seeded only when the table is empty)
INSERT INTO equipment (name, type, status)
SELECT seed.name, seed.type, seed.status
FROM (
    SELECT 'ROV-Alpha Thruster' AS name, 'Propulsion' AS type, 'Available' AS status
    UNION ALL
    SELECT 'Subsea HD Camera', 'Optics', 'In Use'
    UNION ALL
    SELECT 'Sonar Module Mk2', 'Sensor', 'Maintenance'
) AS seed
WHERE NOT EXISTS (SELECT 1 FROM equipment LIMIT 1);
