package main

import (
	"encoding/hex"
	"encoding/json"
	"fmt"
	"os"

	"github.com/cosmos/cosmos-sdk/crypto/keys/multisig"
	"github.com/cosmos/cosmos-sdk/crypto/keys/secp256k1"
	cryptotypes "github.com/cosmos/cosmos-sdk/crypto/types"
	"github.com/cosmos/cosmos-sdk/types/bech32"
)

type KeyVector struct {
	PrivateKey        string `json:"privateKey"`
	CompressedPubkey  string `json:"compressedPubkey"`
	Address           string `json:"address"`
}

type MultisigVector struct {
	CompressedPubkeys []string `json:"compressedPubkeys"`
	Threshold         int      `json:"threshold"`
	Address           string   `json:"address"`
	AminoBytes        string   `json:"aminoBytes"`
}

type Vectors struct {
	Prefix    string           `json:"prefix"`
	Keys      []KeyVector      `json:"keys"`
	Multisigs []MultisigVector `json:"multisigs"`
}

func main() {
	prefix := "nillion"

	privKeyHexes := []string{
		"0000000000000000000000000000000000000000000000000000000000000001",
		"0000000000000000000000000000000000000000000000000000000000000002",
		"0000000000000000000000000000000000000000000000000000000000000006",
	}

	var keys []secp256k1.PubKey
	var keyVectors []KeyVector

	for _, pkHex := range privKeyHexes {
		privBytes, _ := hex.DecodeString(pkHex)
		privKey := &secp256k1.PrivKey{Key: privBytes}
		pubKey := privKey.PubKey().(*secp256k1.PubKey)
		keys = append(keys, *pubKey)

		addr, _ := bech32.ConvertAndEncode(prefix, pubKey.Address())
		keyVectors = append(keyVectors, KeyVector{
			PrivateKey:       pkHex,
			CompressedPubkey: hex.EncodeToString(pubKey.Key),
			Address:          addr,
		})
	}

	// generate multisig vectors for different thresholds and key combinations
	multisigCases := []struct {
		keyIndices []int
		threshold  int
	}{
		{[]int{0, 1, 2}, 2}, // 2-of-3
		{[]int{0, 1, 2}, 3}, // 3-of-3
		{[]int{0, 1, 2}, 1}, // 1-of-3
		{[]int{0, 1}, 2},    // 2-of-2
		{[]int{0}, 1},       // 1-of-1
	}

	var multisigVectors []MultisigVector
	for _, tc := range multisigCases {
		var pubkeys []cryptotypes.PubKey
		var pubkeyHexes []string
		for _, idx := range tc.keyIndices {
			k := keys[idx]
			pubkeys = append(pubkeys, &k)
			pubkeyHexes = append(pubkeyHexes, hex.EncodeToString(k.Key))
		}

		msPubKey := multisig.NewLegacyAminoPubKey(tc.threshold, pubkeys)
		aminoBytes := msPubKey.Bytes()
		addr, _ := bech32.ConvertAndEncode(prefix, msPubKey.Address())

		multisigVectors = append(multisigVectors, MultisigVector{
			CompressedPubkeys: pubkeyHexes,
			Threshold:         tc.threshold,
			Address:           addr,
			AminoBytes:        hex.EncodeToString(aminoBytes),
		})
	}

	// real pubkeys from test wallets (user1, user2, user3)
	// all 6 permutations with threshold=2 to find which ordering
	// produces nillion1p3qwl8ne09u5rdep6we6n2yc2q00wwnn5w94ur
	realPubkeyHexes := []string{
		"033e3c6fb944dafb948113fe3b46a9c5c5a3e1f2d893b84256f5c95b065755135c", // user1
		"0345003443c49650e3dceb4c1cb28b55400e55399cba1ab4ce8d8204d8bb3409f5", // user2
		"02de94be24ff08f39b2bdfecb99432f0d79ed2eac1b471805893a1b862972393bd", // user3
	}
	realPermutations := [][]int{
		{0, 1, 2}, // user1, user2, user3
		{0, 2, 1}, // user1, user3, user2
		{1, 0, 2}, // user2, user1, user3
		{1, 2, 0}, // user2, user3, user1
		{2, 0, 1}, // user3, user1, user2
		{2, 1, 0}, // user3, user2, user1
	}
	for _, perm := range realPermutations {
		var pubkeys []cryptotypes.PubKey
		var pubkeyHexes []string
		for _, idx := range perm {
			pkBytes, _ := hex.DecodeString(realPubkeyHexes[idx])
			pk := &secp256k1.PubKey{Key: pkBytes}
			pubkeys = append(pubkeys, pk)
			pubkeyHexes = append(pubkeyHexes, realPubkeyHexes[idx])
		}
		msPubKey := multisig.NewLegacyAminoPubKey(2, pubkeys)
		aminoBytes := msPubKey.Bytes()
		addr, _ := bech32.ConvertAndEncode(prefix, msPubKey.Address())
		multisigVectors = append(multisigVectors, MultisigVector{
			CompressedPubkeys: pubkeyHexes,
			Threshold:         2,
			Address:           addr,
			AminoBytes:        hex.EncodeToString(aminoBytes),
		})
	}

	vectors := Vectors{
		Prefix:    prefix,
		Keys:      keyVectors,
		Multisigs: multisigVectors,
	}

	out, err := json.MarshalIndent(vectors, "", "  ")
	if err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		os.Exit(1)
	}

	err = os.WriteFile("multisig-vectors.json", out, 0644)
	if err != nil {
		fmt.Fprintf(os.Stderr, "error writing file: %v\n", err)
		os.Exit(1)
	}

	fmt.Println("wrote multisig-vectors.json")
}
