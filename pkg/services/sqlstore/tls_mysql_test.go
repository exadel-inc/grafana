package sqlstore

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/pem"
	"math/big"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/go-sql-driver/mysql"
	"github.com/stretchr/testify/require"
)

func writeTestCACert(t *testing.T) string {
	t.Helper()
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	require.NoError(t, err)
	tmpl := &x509.Certificate{
		SerialNumber:          big.NewInt(1),
		Subject:               pkix.Name{CommonName: "test-ca"},
		NotBefore:             time.Now(),
		NotAfter:              time.Now().Add(time.Hour),
		IsCA:                  true,
		BasicConstraintsValid: true,
	}
	der, err := x509.CreateCertificate(rand.Reader, tmpl, tmpl, &key.PublicKey, key)
	require.NoError(t, err)
	path := filepath.Join(t.TempDir(), "ca.pem")
	require.NoError(t, os.WriteFile(path, pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: der}), 0o600))
	return path
}

func TestMakeCert(t *testing.T) {
	caPath := writeTestCACert(t)

	t.Run("server_cert_name is optional and the driver falls back to the host", func(t *testing.T) {
		tlsConfig, err := makeCert(&DatabaseConfig{CaCertPath: caPath, SslMode: "true"})
		require.NoError(t, err)
		require.Empty(t, tlsConfig.ServerName)
		require.False(t, tlsConfig.InsecureSkipVerify)

		require.NoError(t, mysql.RegisterTLSConfig("test-makecert", tlsConfig))
		t.Cleanup(func() { mysql.DeregisterTLSConfig("test-makecert") })
		cfg, err := mysql.ParseDSN("user:pass@tcp(db.example.com:3306)/grafana?tls=test-makecert")
		require.NoError(t, err)
		require.Equal(t, "db.example.com", cfg.TLS.ServerName)
	})

	t.Run("server_cert_name is used when set", func(t *testing.T) {
		tlsConfig, err := makeCert(&DatabaseConfig{CaCertPath: caPath, SslMode: "true", ServerCertName: "mysql.internal"})
		require.NoError(t, err)
		require.Equal(t, "mysql.internal", tlsConfig.ServerName)
	})

	t.Run("skip-verify disables verification", func(t *testing.T) {
		tlsConfig, err := makeCert(&DatabaseConfig{CaCertPath: caPath, SslMode: "skip-verify"})
		require.NoError(t, err)
		require.True(t, tlsConfig.InsecureSkipVerify)
	})
}
